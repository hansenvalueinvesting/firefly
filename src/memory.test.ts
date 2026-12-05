import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildGraph } from "./graph.js";
import {
  MemoryInputError,
  MemoryPathError,
  deleteFolder,
  deleteMemory,
  emptyTrash,
  extractLinks,
  initMemory,
  listFiles,
  memoryRoot,
  moveFolder,
  normalizePath,
  resolveLink,
  resolvePath,
  trashDir,
  writeMemory,
} from "./memory.js";

let home: string;
let root: string;

const put = (rel: string, content = "") => {
  const abs = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-test-"));
  root = memoryRoot(home);
  initMemory(home);
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe("init", () => {
  it("creates the starter memory inside the app folder", () => {
    expect(listFiles(root)).toEqual(["CORE.md", "peripheral/peripheral.md"]);
    // The app folder holds only the memory; nothing else lives inside memory/.
    expect(fs.readdirSync(home)).toEqual(["memory"]);
  });

  it("leaves hidden system files out of a new memory", () => {
    const templates = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-templates-"));
    fs.mkdirSync(path.join(templates, "peripheral"));
    fs.writeFileSync(path.join(templates, "CORE.md"), "Nothing saved yet.\n");
    fs.writeFileSync(path.join(templates, ".DS_Store"), "junk");
    fs.writeFileSync(path.join(templates, "peripheral", "peripheral.md"), "# Peripheral\n");
    fs.writeFileSync(path.join(templates, "peripheral", ".DS_Store"), "junk");
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-fresh-"));
    try {
      const result = initMemory(fresh, templates);
      expect(result.created).toEqual(["CORE.md", "peripheral/peripheral.md"]);
      expect(fs.readdirSync(memoryRoot(fresh)).sort()).toEqual(["CORE.md", "peripheral"]);
      expect(fs.readdirSync(path.join(memoryRoot(fresh), "peripheral"))).toEqual(["peripheral.md"]);
    } finally {
      fs.rmSync(templates, { recursive: true, force: true });
      fs.rmSync(fresh, { recursive: true, force: true });
    }
  });

  it("never overwrites existing memory when run again", () => {
    put("CORE.md", "my facts");
    const again = initMemory(home);
    expect(again.created).toEqual([]);
    expect(again.kept).toContain("CORE.md");
    expect(fs.readFileSync(path.join(root, "CORE.md"), "utf8")).toBe("my facts");
  });

  it("turns each folder's INDEX.md into the folder's own memory, losing nothing", () => {
    put("peripheral/INDEX.md", "# Peripheral\n\n- [[people]] — family and friends (folder)\n- [[jinx]] — the assistant (folder)\n");
    put("peripheral/people/INDEX.md", "# People\n\n- [[emma]] — Hansen's girlfriend\n");
    put("peripheral/people/emma.md", "# Emma\n");
    // A memory already named for its folder becomes the folder's memory, with the list added at its end.
    put("peripheral/jinx/INDEX.md", "# Jinx\n\n- [[bridge]] — how messages reach it\n");
    put("peripheral/jinx/jinx.md", "# Jinx\nThe assistant.\n");
    put("peripheral/jinx/bridge.md", "See [[people/INDEX]] and [[jinx/INDEX.md|the folder]].\n");
    const result = initMemory(home);
    expect(result.converted).toHaveLength(3);
    const files = listFiles(root);
    expect(files.some((f) => f.endsWith("INDEX.md"))).toBe(false);
    expect(fs.readFileSync(path.join(root, "peripheral", "people", "people.md"), "utf8")).toBe("# People\n\n- [[emma]] — Hansen's girlfriend\n");
    expect(fs.readFileSync(path.join(root, "peripheral", "jinx", "jinx.md"), "utf8")).toBe(
      "# Jinx\nThe assistant.\n\n## In this folder\n\n- [[bridge]] — how messages reach it\n",
    );
    expect(fs.readFileSync(path.join(root, "peripheral", "peripheral.md"), "utf8")).toContain("[[people]] — family and friends");
    expect(fs.readFileSync(path.join(root, "peripheral", "jinx", "bridge.md"), "utf8")).toBe("See [[people]] and [[jinx|the folder]].\n");
    for (const file of files) {
      for (const link of extractLinks(fs.readFileSync(path.join(root, ...file.split("/")), "utf8"))) {
        expect(resolveLink(link, files).ok, `${file}: [[${link}]]`).toBe(true);
      }
    }
    // Running again changes nothing.
    expect(initMemory(home).converted).toBeUndefined();
  });

  it("retires the top-level INDEX.md of an older memory to the trash, losing nothing", () => {
    put("INDEX.md", "# Index\n\n- [[peripheral]] — everything else\n");
    const again = initMemory(home);
    expect(again.retired).toBeTruthy();
    expect(listFiles(root)).toEqual(["CORE.md", "peripheral/peripheral.md"]);
    const kept = fs.readdirSync(path.join(home, "trash")).filter((f) => f.endsWith("__INDEX.md"));
    expect(kept).toHaveLength(1);
    expect(fs.readFileSync(path.join(home, "trash", kept[0]!), "utf8")).toContain("[[peripheral]]");
  });
});

describe("path rejection", () => {
  const bad = [
    "../secrets.md",
    "peripheral/../../secrets.md",
    "/etc/passwd.md",
    "~/notes.md",
    "C:\\Users\\x\\notes.md",
    "..\\..\\notes.md",
    ".state/events.md",
    "peripheral/.hidden/x.md",
    "a\0b.md",
  ];
  for (const p of bad) {
    it(`rejects ${JSON.stringify(p)}`, () => {
      expect(() => resolvePath(root, p, { allowFolder: true })).toThrow(MemoryPathError);
    });
  }

  it("rejects files that are not markdown", () => {
    expect(() => resolvePath(root, "notes.txt", { allowFolder: true })).toThrow(MemoryPathError);
    expect(() => resolvePath(root, "peripheral/data.json")).toThrow(MemoryPathError);
    expect(() => resolvePath(root, ".md")).toThrow(MemoryPathError);
  });

  it("rejects non-string paths", () => {
    expect(() => normalizePath(undefined)).toThrow(MemoryPathError);
    expect(() => normalizePath(42)).toThrow(MemoryPathError);
  });

  it("rejects a symlink that leads outside the memory folder", () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-outside-"));
    fs.writeFileSync(path.join(outside, "secret.md"), "nope");
    fs.symlinkSync(outside, path.join(root, "escape"));
    expect(() => resolvePath(root, "escape/secret.md")).toThrow(MemoryPathError);
    expect(listFiles(root)).not.toContain("escape/secret.md");
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it("accepts and canonicalises valid paths", () => {
    expect(resolvePath(root, "./peripheral//auth-system.md").rel).toBe("peripheral/auth-system.md");
    expect(resolvePath(root, "peripheral\\auth-system.md").rel).toBe("peripheral/auth-system.md");
    expect(resolvePath(root, "CORE.md").abs).toBe(path.join(root, "CORE.md"));
  });

  it("resolves a folder to its own memory only when folders are allowed", () => {
    expect(resolvePath(root, "peripheral", { allowFolder: true })).toMatchObject({
      rel: "peripheral/peripheral.md",
      viaFolder: true,
    });
    expect(resolvePath(root, "peripheral/", { allowFolder: true }).rel).toBe("peripheral/peripheral.md");
    // There is nothing above peripheral: the top of the memory leads to it.
    expect(resolvePath(root, "", { allowFolder: true }).rel).toBe("peripheral/peripheral.md");
    expect(resolvePath(root, "core.md").rel).toBe("CORE.md");
    expect(() => resolvePath(root, "peripheral")).toThrow(MemoryPathError);
  });
});

describe("link extraction", () => {
  it("finds links, aliases and headings, and skips code", () => {
    const md = [
      "See [[auth-system]] and [[events/2026-launch|the launch]].",
      "Also [[project-alpha#Status]] and [[auth-system]] again.",
      "`[[inline-code]]`",
      "```",
      "[[fenced-code]]",
      "```",
    ].join("\n");
    expect(extractLinks(md)).toEqual(["auth-system", "events/2026-launch", "project-alpha"]);
  });
});

describe("link resolution", () => {
  const files = [
    "CORE.md",
    "peripheral/peripheral.md",
    "peripheral/auth-system.md",
    "peripheral/project-alpha.md",
    "peripheral/events/events.md",
    "peripheral/events/2026-launch.md",
    "peripheral/archive/archive.md",
    "peripheral/archive/2026-launch.md",
  ];

  it("resolves by file name anywhere in the memory", () => {
    expect(resolveLink("auth-system", files)).toEqual({ ok: true, path: "peripheral/auth-system.md" });
    expect(resolveLink("CORE", files)).toEqual({ ok: true, path: "CORE.md" });
    expect(resolveLink("auth-system.md", files)).toEqual({ ok: true, path: "peripheral/auth-system.md" });
  });

  it("reports duplicates as ambiguous instead of guessing", () => {
    expect(resolveLink("2026-launch", files)).toEqual({
      ok: false,
      reason: "ambiguous",
      candidates: ["peripheral/archive/2026-launch.md", "peripheral/events/2026-launch.md"],
    });
  });

  it("uses a path to tell duplicates apart", () => {
    expect(resolveLink("events/2026-launch", files)).toEqual({
      ok: true,
      path: "peripheral/events/2026-launch.md",
    });
    expect(resolveLink("peripheral/archive/2026-launch", files)).toEqual({
      ok: true,
      path: "peripheral/archive/2026-launch.md",
    });
  });

  it("resolves a folder link to that folder's own memory", () => {
    expect(resolveLink("events", files)).toEqual({ ok: true, path: "peripheral/events/events.md" });
    expect(resolveLink("peripheral", files)).toEqual({ ok: true, path: "peripheral/peripheral.md" });
    expect(resolveLink("peripheral/events/", files)).toEqual({ ok: true, path: "peripheral/events/events.md" });
  });

  it("treats a folder and its own memory as one target", () => {
    expect(resolveLink("events/events", files)).toEqual({ ok: true, path: "peripheral/events/events.md" });
    expect(resolveLink("events/events.md", files)).toEqual({ ok: true, path: "peripheral/events/events.md" });
  });

  it("falls back to a case-insensitive match", () => {
    expect(resolveLink("Auth-System", files)).toEqual({ ok: true, path: "peripheral/auth-system.md" });
  });

  it("reports missing and unsafe targets as not found", () => {
    expect(resolveLink("nothing-here", files)).toMatchObject({ ok: false, reason: "not-found" });
    expect(resolveLink("../CORE", files)).toMatchObject({ ok: false, reason: "not-found" });
    expect(resolveLink("  ", files)).toMatchObject({ ok: false, reason: "not-found" });
  });
});

describe("graph", () => {
  it("builds hierarchy and reference edges from the files on disk", () => {
    put("peripheral/peripheral.md", "# Peripheral\n\n- [[auth-system]] — login\n- [[events]] — dated events (folder)\n");
    put("peripheral/auth-system.md", "Login. Related: [[2026-launch]] and [[ghost]].");
    put("peripheral/events/events.md", "# Events\n\n- [[2026-launch]] — the launch\n");
    put("peripheral/events/2026-launch.md", "Launched. See [[CORE]].");

    const graph = buildGraph(root);

    expect(graph.nodes.map((n) => `${n.kind}:${n.id}`).sort()).toEqual([
      "core:CORE.md",
      "file:peripheral/auth-system.md",
      "file:peripheral/events/2026-launch.md",
      "folder:peripheral/events/events.md",
      "folder:peripheral/peripheral.md",
    ]);
    expect(graph.nodes.find((n) => n.id === "CORE.md")?.root).toBe(true);

    const edges = graph.edges.map((e) => `${e.type}: ${e.source} -> ${e.target}`).sort();
    expect(edges).toEqual([
      "hierarchy: CORE.md -> peripheral/peripheral.md",
      "hierarchy: peripheral/events/events.md -> peripheral/events/2026-launch.md",
      "hierarchy: peripheral/peripheral.md -> peripheral/auth-system.md",
      "hierarchy: peripheral/peripheral.md -> peripheral/events/events.md",
      "reference: peripheral/auth-system.md -> peripheral/events/2026-launch.md",
      "reference: peripheral/events/2026-launch.md -> CORE.md",
    ]);

    expect(graph.broken).toEqual([
      { from: "peripheral/auth-system.md", link: "ghost", reason: "not-found", candidates: [] },
    ]);
  });

  it("ignores app state and flags a folder with no memory of its own", () => {
    fs.mkdirSync(path.join(root, ".state"), { recursive: true });
    fs.writeFileSync(path.join(root, ".state", "notes.md"), "x");
    put("peripheral/loose/thing.md", "x");

    const graph = buildGraph(root);
    expect(graph.nodes.some((n) => n.id.includes(".state"))).toBe(false);
    expect(graph.nodes.find((n) => n.id === "peripheral/loose/loose.md")?.missing).toBe(true);
  });
});

describe("whole folders", () => {
  const read = (rel: string) => fs.readFileSync(path.join(root, ...rel.split("/")), "utf8");
  const seed = () => {
    writeMemory(root, "peripheral/example_folder/example_memory.md", "one", "first memory");
    writeMemory(root, "peripheral/example_folder/inner/deep_memory.md", "two, see [[example_memory]]", "second memory");
    writeMemory(root, "peripheral/other_memory.md", "- [[example_memory]]\n\nsee [[deep_memory]] for more", "an outside memory");
    writeMemory(root, "peripheral/target_folder/placeholder.md", "x", "a place to move into");
  };

  it("deletes a folder with everything in it, to the trash", () => {
    seed();
    const result = deleteFolder(root, "peripheral/example_folder", trashDir(home));
    expect(result.removed).toEqual([
      "peripheral/example_folder/example_folder.md",
      "peripheral/example_folder/example_memory.md",
      "peripheral/example_folder/inner/deep_memory.md",
      "peripheral/example_folder/inner/inner.md",
    ]);
    expect(listFiles(root).some((file) => file.startsWith("peripheral/example_folder/"))).toBe(false);
    // Nothing is destroyed: the folder sits in the trash as it was.
    expect(fs.readFileSync(path.join(result.trashedTo, "inner", "deep_memory.md"), "utf8")).toContain("two");
    // The parent index no longer lists it, a bare link line elsewhere is gone, a link in prose is reported.
    expect(read("peripheral/peripheral.md")).not.toContain("example_folder");
    expect(read("peripheral/other_memory.md")).not.toContain("- [[example_memory]]");
    expect(result.stillLinkedFrom).toEqual(["peripheral/other_memory.md"]);
  });

  it("accepts the folder named by its own memory", () => {
    seed();
    expect(deleteFolder(root, "peripheral/example_folder/example_folder.md", trashDir(home)).folder).toBe("peripheral/example_folder");
  });

  it("will not delete the folders every memory hangs from, or a plain memory", () => {
    seed();
    expect(() => deleteFolder(root, "peripheral", trashDir(home))).toThrow(MemoryInputError);
    expect(() => deleteFolder(root, "", trashDir(home))).toThrow(MemoryInputError);
    expect(() => deleteFolder(root, "peripheral/other_memory.md", trashDir(home))).toThrow(MemoryInputError);
    expect(listFiles(root)).toContain("peripheral/example_folder/example_memory.md");
  });

  it("an agent's delete still refuses a folder that holds something", () => {
    seed();
    expect(() => deleteMemory(root, "peripheral/example_folder", trashDir(home))).toThrow(/still holds/);
  });

  it("moves a folder with everything in it and keeps it findable", () => {
    seed();
    const result = moveFolder(root, "peripheral/example_folder", "peripheral/target_folder/example_folder");
    expect(result.from).toBe("peripheral/example_folder/example_folder.md");
    expect(result.to).toBe("peripheral/target_folder/example_folder/example_folder.md");
    expect(result.moved).toHaveLength(4);
    expect(listFiles(root)).toContain("peripheral/target_folder/example_folder/inner/deep_memory.md");
    expect(listFiles(root).some((file) => file.startsWith("peripheral/example_folder/"))).toBe(false);
    // The entry moved from the old parent's index to the new one, with its summary.
    expect(read("peripheral/peripheral.md")).not.toContain("[[example_folder]]");
    expect(read("peripheral/target_folder/target_folder.md")).toContain("[[example_folder]] — Example folder");
    // Every link still leads to the same memory.
    const files = listFiles(root);
    for (const file of files) {
      for (const link of extractLinks(read(file))) expect(resolveLink(link, files).ok, `${file}: [[${link}]]`).toBe(true);
    }
  });

  it("renames a folder and its title", () => {
    seed();
    moveFolder(root, "peripheral/example_folder", "peripheral/new_name");
    expect(read("peripheral/new_name/new_name.md").startsWith("# New name\n")).toBe(true);
    expect(read("peripheral/peripheral.md")).toContain("[[new_name]] — Example folder");
    expect(read("peripheral/peripheral.md")).not.toContain("[[example_folder]]");
  });

  it("rewrites a link that only a path could tell apart", () => {
    seed();
    writeMemory(root, "peripheral/target_folder/example_memory.md", "a namesake", "same name, other folder");
    writeMemory(root, "peripheral/pointer.md", "see [[example_folder/example_memory]]", "points by path");
    moveFolder(root, "peripheral/example_folder", "peripheral/renamed");
    const files = listFiles(root);
    const [link] = extractLinks(read("peripheral/pointer.md"));
    expect(resolveLink(link!, files)).toEqual({ ok: true, path: "peripheral/renamed/example_memory.md" });
  });

  it("refuses moves that make no sense, and changes nothing", () => {
    seed();
    const before = listFiles(root);
    expect(() => moveFolder(root, "peripheral/example_folder", "peripheral/example_folder/inner/again")).toThrow(/into itself/);
    expect(() => moveFolder(root, "peripheral/example_folder", "peripheral/target_folder")).toThrow(/already something/);
    expect(() => moveFolder(root, "peripheral/example_folder", "peripheral/nowhere/example_folder")).toThrow(/no folder/);
    expect(() => moveFolder(root, "peripheral", "peripheral/target_folder/peripheral")).toThrow(MemoryInputError);
    expect(() => moveFolder(root, "peripheral/example_folder", "../outside")).toThrow(MemoryPathError);
    expect(listFiles(root)).toEqual(before);
  });
});

describe("emptyTrash", () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-trash-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("removes what has been in the trash longer than a month and keeps the rest", () => {
    const trash = trashDir(home);
    fs.mkdirSync(path.join(trash, "fireflies", "2026-10-01T00-00-00-000Z__old-one"), { recursive: true });
    fs.mkdirSync(path.join(trash, "fireflies", "2026-11-20T00-00-00-000Z__new-one"), { recursive: true });
    fs.writeFileSync(path.join(trash, "2026-10-15T12-00-00-000Z__peripheral__a.md"), "old");
    fs.writeFileSync(path.join(trash, "2026-10-20T12-00-00-000Z__rewound__peripheral__b.md"), "old");
    fs.writeFileSync(path.join(trash, "2026-11-25T12-00-00-000Z__peripheral__c.md"), "new");
    const now = Date.parse("2026-12-03T00:00:00Z");
    expect(emptyTrash(home, now)).toEqual([
      "2026-10-15T12-00-00-000Z__peripheral__a.md",
      "2026-10-20T12-00-00-000Z__rewound__peripheral__b.md",
      "fireflies/2026-10-01T00-00-00-000Z__old-one",
    ]);
    expect(fs.readdirSync(trash).sort()).toEqual(["2026-11-25T12-00-00-000Z__peripheral__c.md", "fireflies"]);
    expect(fs.readdirSync(path.join(trash, "fireflies"))).toEqual(["2026-11-20T00-00-00-000Z__new-one"]);
  });

  it("does nothing when there is no trash", () => {
    expect(emptyTrash(home)).toEqual([]);
  });
});
