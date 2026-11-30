import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildGraph } from "./graph.js";
import {
  MemoryPathError,
  extractLinks,
  initMemory,
  listFiles,
  memoryRoot,
  normalizePath,
  resolveLink,
  resolvePath,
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
    expect(listFiles(root)).toEqual(["CORE.md", "INDEX.md", "peripheral/INDEX.md"]);
    // The app folder holds only the memory; nothing else lives inside memory/.
    expect(fs.readdirSync(home)).toEqual(["memory"]);
  });

  it("leaves hidden system files out of a new memory", () => {
    const templates = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-templates-"));
    fs.mkdirSync(path.join(templates, "peripheral"));
    fs.writeFileSync(path.join(templates, "INDEX.md"), "# Index\n");
    fs.writeFileSync(path.join(templates, ".DS_Store"), "junk");
    fs.writeFileSync(path.join(templates, "peripheral", "INDEX.md"), "# Peripheral\n");
    fs.writeFileSync(path.join(templates, "peripheral", ".DS_Store"), "junk");
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-fresh-"));
    try {
      const result = initMemory(fresh, templates);
      expect(result.created).toEqual(["INDEX.md", "peripheral/INDEX.md"]);
      expect(fs.readdirSync(memoryRoot(fresh)).sort()).toEqual(["INDEX.md", "peripheral"]);
      expect(fs.readdirSync(path.join(memoryRoot(fresh), "peripheral"))).toEqual(["INDEX.md"]);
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

  it("resolves a folder to its INDEX.md only when folders are allowed", () => {
    expect(resolvePath(root, "peripheral", { allowFolder: true })).toMatchObject({
      rel: "peripheral/INDEX.md",
      viaFolder: true,
    });
    expect(resolvePath(root, "peripheral/", { allowFolder: true }).rel).toBe("peripheral/INDEX.md");
    expect(resolvePath(root, "", { allowFolder: true }).rel).toBe("INDEX.md");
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
    "INDEX.md",
    "peripheral/INDEX.md",
    "peripheral/auth-system.md",
    "peripheral/project-alpha.md",
    "peripheral/events/INDEX.md",
    "peripheral/events/2026-launch.md",
    "peripheral/archive/INDEX.md",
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

  it("resolves a folder link to that folder's INDEX.md", () => {
    expect(resolveLink("events", files)).toEqual({ ok: true, path: "peripheral/events/INDEX.md" });
    expect(resolveLink("peripheral", files)).toEqual({ ok: true, path: "peripheral/INDEX.md" });
    expect(resolveLink("peripheral/events/", files)).toEqual({ ok: true, path: "peripheral/events/INDEX.md" });
  });

  it("resolves [[INDEX]] to the root index, and a path to a folder's own", () => {
    expect(resolveLink("INDEX", files)).toEqual({ ok: true, path: "INDEX.md" });
    expect(resolveLink("events/INDEX", files)).toEqual({ ok: true, path: "peripheral/events/INDEX.md" });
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
    put("peripheral/INDEX.md", "# Peripheral\n\n- [[auth-system]] — login\n- [[events]] — dated events (folder)\n");
    put("peripheral/auth-system.md", "Login. Related: [[2026-launch]] and [[ghost]].");
    put("peripheral/events/INDEX.md", "# Events\n\n- [[2026-launch]] — the launch\n");
    put("peripheral/events/2026-launch.md", "Launched. See [[CORE]].");

    const graph = buildGraph(root);

    expect(graph.nodes.map((n) => `${n.kind}:${n.id}`).sort()).toEqual([
      "core:CORE.md",
      "file:peripheral/auth-system.md",
      "file:peripheral/events/2026-launch.md",
      "folder:INDEX.md",
      "folder:peripheral/INDEX.md",
      "folder:peripheral/events/INDEX.md",
    ]);
    expect(graph.nodes.find((n) => n.id === "INDEX.md")?.root).toBe(true);

    const edges = graph.edges.map((e) => `${e.type}: ${e.source} -> ${e.target}`).sort();
    expect(edges).toEqual([
      "hierarchy: INDEX.md -> CORE.md",
      "hierarchy: INDEX.md -> peripheral/INDEX.md",
      "hierarchy: peripheral/INDEX.md -> peripheral/auth-system.md",
      "hierarchy: peripheral/INDEX.md -> peripheral/events/INDEX.md",
      "hierarchy: peripheral/events/INDEX.md -> peripheral/events/2026-launch.md",
      "reference: peripheral/auth-system.md -> peripheral/events/2026-launch.md",
      "reference: peripheral/events/2026-launch.md -> CORE.md",
    ]);

    expect(graph.broken).toEqual([
      { from: "peripheral/auth-system.md", link: "ghost", reason: "not-found", candidates: [] },
    ]);
  });

  it("ignores app state and flags a folder with no INDEX.md", () => {
    fs.mkdirSync(path.join(root, ".state"), { recursive: true });
    fs.writeFileSync(path.join(root, ".state", "notes.md"), "x");
    put("peripheral/loose/thing.md", "x");

    const graph = buildGraph(root);
    expect(graph.nodes.some((n) => n.id.includes(".state"))).toBe(false);
    expect(graph.nodes.find((n) => n.id === "peripheral/loose/INDEX.md")?.missing).toBe(true);
  });
});
