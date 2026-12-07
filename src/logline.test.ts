import { describe, expect, it } from "vitest";
import { createFolder, formatEvent } from "./logline.js";
import type { FireflyEvent } from "./sessions.js";

const ts = "2026-12-07T08:15:35.000Z";
const search = (session: string, found?: string): FireflyEvent => ({
  ts,
  session,
  type: "search",
  query: "firefly release steps",
  thinking: found ? { steps: [], found, folder: false } : { steps: [] },
});
const read = (session: string, path: string): FireflyEvent => ({ ts, session, type: "enlighten", path });

describe("one enlighten call shows as one line", () => {
  it("drops the read that follows a search for what it found", () => {
    const keep = createFolder();
    const found = "peripheral/releases/firefly-release-steps.md";
    expect([search("a", found), read("a", found)].map((e) => keep(e))).toEqual([true, false]);
  });

  it("keeps a later read of the same memory, and reads from other sessions", () => {
    const keep = createFolder();
    const found = "peripheral/x.md";
    expect([search("a", found), read("b", found), read("a", found), read("a", found)].map((e) => keep(e))).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });

  it("names the search line enlighten, with what it opened", () => {
    const line = formatEvent(search("a", "peripheral/x.md"), "claude-code", false);
    expect(line).toContain("enlighten");
    expect(line).toContain('"firefly release steps" → peripheral/x.md');
    expect(formatEvent(search("a"), null, false)).toContain("→ nothing fit");
  });
});
