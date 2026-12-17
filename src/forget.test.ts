import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findToForget, unitsOf, without } from "./forget.js";
import { initMemory, memoryRoot, writeMemory } from "./memory.js";

describe("units of a memory", () => {
  const memory = "# Supplier\n\nLintek has been the supplier since April. Lead time is 14 weeks.\n- Minimum order: 2,000 units.\n- Contact: Grace Lin.\n\nMei, 2026-05-02.\n";

  it("are its sentences and list items, without its headings", () => {
    expect(unitsOf(memory).map((u) => u.text)).toEqual([
      "Lintek has been the supplier since April.",
      "Lead time is 14 weeks.",
      "- Minimum order: 2,000 units.",
      "- Contact: Grace Lin.",
      "Mei, 2026-05-02.",
    ]);
  });

  it("come out cleanly: a sentence leaves its line, a list item leaves no gap", () => {
    const units = unitsOf(memory);
    expect(without(memory, units[0]!)).toContain("\n\nLead time is 14 weeks.\n- Minimum order");
    expect(without(memory, units[1]!)).toContain("Lintek has been the supplier since April.\n- Minimum order");
    expect(without(memory, units[2]!)).toContain("14 weeks.\n- Contact: Grace Lin.\n");
    expect(without(memory, units[4]!)).toBe("# Supplier\n\nLintek has been the supplier since April. Lead time is 14 weeks.\n- Minimum order: 2,000 units.\n- Contact: Grace Lin.\n\n");
  });
});

describe("finding what to forget", () => {
  let home: string;
  let root: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-forget-"));
    root = memoryRoot(home);
    initMemory(home);
    writeMemory(root, "peripheral/chip-supplier.md", "# Chip supplier\n\nLintek supplies the chip.\n- Lead time: 14 weeks.\n- Price: 4 dollars a chip.\n");
    writeMemory(root, "peripheral/office.md", "# Office\n\nThe office is in Sheffield.\n");
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("picks the one sentence that says it, in the memory it belongs to", async () => {
    const hit = await findToForget(root, "forget the chip supplier's lead time");
    expect(hit?.path).toBe("peripheral/chip-supplier.md");
    expect(hit?.unit?.text).toBe("- Lead time: 14 weeks.");
  });

  it("takes the whole memory when only its title is named, and nothing when nothing fits", async () => {
    const whole = await findToForget(root, "forget about the office");
    expect(whole?.path).toBe("peripheral/office.md");
    expect(whole?.unit).toBeUndefined();
    expect(await findToForget(root, "forget the wedding date")).toBeUndefined();
  });

  it("takes nothing out when two parts fit equally, and names both", async () => {
    writeMemory(root, "peripheral/launch.md", "# Launch\n\nThe launch date was first May.\nThe launch date is now June.\n");
    const hit = await findToForget(root, "forget the launch date");
    expect(hit?.unit).toBeUndefined();
    expect(hit?.unsure?.map((u) => u.text).sort()).toEqual(["The launch date is now June.", "The launch date was first May."]);
  });
});
