import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildGraph } from "./graph.js";
import {
  LONG_INDEX_WORDS,
  LONG_WORDS,
  MemoryInputError,
  MemoryNotFoundError,
  MemoryPathError,
  createMemory,
  deleteMemory,
  initMemory,
  linkMemory,
  listFiles,
  memoryRoot,
  memoryOverview,
  modifyMemory,
  moveMemory,
  ownCore,
  readMemory,
  renderIndex,
  serveCore,
  trashDir,
  wordCount,
  writeMemory,
} from "./memory.js";
import { keywordSearch } from "./search.js";
import { startServer, type RunningServer } from "./server.js";

let home: string;
let root: string;
const read = (rel: string) => fs.readFileSync(path.join(root, ...rel.split("/")), "utf8");

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-test-"));
  root = memoryRoot(home);
  initMemory(home);
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("enlighten (read)", () => {
  it("reads a file, and a folder as its INDEX.md", () => {
    expect(readMemory(root, "CORE.md").content).toBe("Nothing saved yet.\n");
    expect(readMemory(root, "peripheral")).toMatchObject({ path: "peripheral/INDEX.md" });
    expect(readMemory(root, "").path).toBe("peripheral/INDEX.md");
  });

  it("lists the nearest valid paths when the file does not exist", () => {
    writeMemory(root, "peripheral/auth-system.md", "x", "login");
    try {
      readMemory(root, "peripheral/auth-sytem.md");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(MemoryNotFoundError);
      expect((err as MemoryNotFoundError).suggestions[0]).toBe("peripheral/auth-system.md");
      expect((err as Error).message).toContain("Nearest paths");
    }
  });
});

describe("write", () => {
  it("creates a file and adds its summary to the parent INDEX", () => {
    const result = writeMemory(root, "peripheral/auth-system.md", "# Auth\n", "How login works");
    expect(result.created).toBe(true);
    expect(result.indexLines).toEqual([
      { index: "peripheral/INDEX.md", line: "- [[auth-system]] — How login works" },
    ]);
    expect(read("peripheral/INDEX.md")).toBe("# Peripheral\n\n- [[auth-system]] — How login works\n");
  });

  it("requires a summary for a new file but not for an update", () => {
    expect(() => writeMemory(root, "peripheral/x.md", "x")).toThrow(MemoryInputError);
    expect(() => writeMemory(root, "peripheral/x.md", "x", "   ")).toThrow(MemoryInputError);
    expect(listFiles(root)).not.toContain("peripheral/x.md");

    writeMemory(root, "peripheral/x.md", "one", "A thing");
    const update = writeMemory(root, "peripheral/x.md", "two");
    expect(update).toMatchObject({ created: false, indexLines: [], content: "two" });
    expect(read("peripheral/INDEX.md").match(/\[\[x\]\]/g)).toHaveLength(1);
  });

  it("does not add a second index line when the INDEX already links the file", () => {
    fs.writeFileSync(path.join(root, "peripheral/INDEX.md"), "# Peripheral\n\n- [[notes]] — mine\n");
    const result = writeMemory(root, "peripheral/notes.md", "n", "Some notes");
    expect(result.indexLines).toEqual([]);
  });

  it("creates missing folders with an INDEX.md and links them from the parent", () => {
    const result = writeMemory(root, "peripheral/events/2026-launch.md", "Launched.", "The 2026 launch");
    expect(read("peripheral/events/INDEX.md")).toBe("# Events\n\n- [[2026-launch]] — The 2026 launch\n");
    expect(read("peripheral/INDEX.md")).toContain("- [[events]] — The 2026 launch (folder)");
    expect(result.indexLines.map((l) => l.index)).toEqual(["peripheral/INDEX.md", "peripheral/events/INDEX.md"]);

    const graph = buildGraph(root);
    expect(graph.broken).toEqual([]);
    expect(graph.nodes.some((n) => n.missing)).toBe(false);
  });

  it("uses a path in the index line when the file name is not unique", () => {
    writeMemory(root, "peripheral/events/launch.md", "a", "Launch event");
    const result = writeMemory(root, "peripheral/archive/launch.md", "b", "Old launch");
    expect(result.indexLines.at(-1)).toEqual({
      index: "peripheral/archive/INDEX.md",
      line: "- [[archive/launch]] — Old launch",
    });
  });

  it("overwrites CORE.md without touching the index", () => {
    const result = writeMemory(root, "CORE.md", "# Core\n\n- Hansen prefers TypeScript\n");
    expect(result).toMatchObject({ created: false, indexLines: [] });
  });

  it("rejects unsafe and non-markdown paths", () => {
    expect(() => writeMemory(root, "../evil.md", "x", "s")).toThrow(MemoryPathError);
    expect(() => writeMemory(root, "peripheral/x.txt", "x", "s")).toThrow(MemoryPathError);
    expect(() => writeMemory(root, "peripheral", "x", "s")).toThrow(MemoryPathError);
  });
});

describe("link", () => {
  beforeEach(() => {
    writeMemory(root, "peripheral/auth-system.md", "# Auth\n\nLogin details.\n", "login");
    writeMemory(root, "peripheral/project-alpha.md", "# Alpha\n", "main app");
    writeMemory(root, "peripheral/events/2026-launch.md", "Launched.", "launch");
  });

  it("creates a Related heading and adds the link", () => {
    const result = linkMemory(root, "peripheral/auth-system.md", "peripheral/project-alpha.md");
    expect(result.added).toBe(true);
    expect(read("peripheral/auth-system.md")).toBe(
      "# Auth\n\nLogin details.\n\n## Related\n\n- [[project-alpha]]\n",
    );
  });

  it("adds to an existing Related section and skips duplicates", () => {
    linkMemory(root, "peripheral/auth-system.md", "peripheral/project-alpha.md");
    linkMemory(root, "peripheral/auth-system.md", "peripheral/events/2026-launch.md");
    const again = linkMemory(root, "peripheral/auth-system.md", "peripheral/project-alpha.md");
    expect(again.added).toBe(false);
    expect(read("peripheral/auth-system.md")).toBe(
      "# Auth\n\nLogin details.\n\n## Related\n\n- [[project-alpha]]\n- [[2026-launch]]\n",
    );
  });

  it("keeps sections that come after Related", () => {
    fs.writeFileSync(
      path.join(root, "peripheral/project-alpha.md"),
      "# Alpha\n\n## Related\n\n- [[auth-system]]\n\n## Notes\n\nText.\n",
    );
    linkMemory(root, "peripheral/project-alpha.md", "peripheral/events");
    expect(read("peripheral/project-alpha.md")).toBe(
      "# Alpha\n\n## Related\n\n- [[auth-system]]\n- [[events]]\n\n## Notes\n\nText.\n",
    );
  });

  it("shows up as a reference edge on the graph", () => {
    linkMemory(root, "peripheral/auth-system.md", "peripheral/project-alpha.md");
    expect(buildGraph(root).edges).toContainEqual({
      source: "peripheral/auth-system.md",
      target: "peripheral/project-alpha.md",
      type: "reference",
    });
  });

  it("rejects missing files and self links", () => {
    expect(() => linkMemory(root, "peripheral/auth-system.md", "peripheral/nope.md")).toThrow(MemoryNotFoundError);
    expect(() => linkMemory(root, "CORE.md", "CORE.md")).toThrow(MemoryInputError);
  });
});

describe("write, as an agent calls it", () => {
  it("only makes new memories: a path that holds one is refused and left alone", () => {
    createMemory(root, "peripheral/x.md", "one", "A thing");
    expect(() => createMemory(root, "peripheral/x.md", "two", "A thing")).toThrow(/modify\("peripheral\/x\.md", content\)/);
    expect(() => createMemory(root, "CORE.md", "two")).toThrow(MemoryInputError);
    expect(read("peripheral/x.md")).toBe("one");
  });

  it("puts a memory in peripheral when the path names nowhere else", () => {
    expect(createMemory(root, "notes.md", "n", "Notes").path).toBe("peripheral/notes.md");
    expect(createMemory(root, "example_folder/more.md", "m", "More").path).toBe("peripheral/example_folder/more.md");
    expect(listFiles(root)).not.toContain("notes.md");
  });
});

describe("lists", () => {
  it("shows each line as the full path to read next: a folder ends in /, a memory in .md", () => {
    writeMemory(root, "peripheral/auth-system.md", "x", "login");
    writeMemory(root, "peripheral/events/2026-launch.md", "x", "the launch");
    const list = renderIndex(root, read("peripheral/INDEX.md"));
    expect(list).toContain("peripheral/auth-system.md — login");
    expect(list).toContain("peripheral/events/ — the launch");
    expect(list).not.toContain("[[");
    expect(list).not.toContain("(folder)");
    // The file on disk keeps its links, for the map and for anyone who opens it.
    expect(read("peripheral/INDEX.md")).toContain("- [[auth-system]] — login");
  });

  it("says so when a list is empty", () => {
    expect(renderIndex(root, read("peripheral/INDEX.md"))).toContain("This list is empty: nothing is saved here yet.");
  });
});

describe("modify", () => {
  beforeEach(() => {
    writeMemory(root, "peripheral/deploy.md", "# Deploy\n\n- Day: Friday\n- Owner: Sam\n", "releases");
  });

  it("replaces the whole memory with the new text, and says what it held", () => {
    const result = modifyMemory(root, "peripheral/deploy.md", "# Deploy\n\n- Day: Thursday\n");
    expect(result.content).toBe("# Deploy\n\n- Day: Thursday\n");
    expect(result.was).toContain("- Owner: Sam");
    expect(read("peripheral/deploy.md")).toBe(result.content);
    // The folder's list is untouched.
    expect(read("peripheral/INDEX.md").match(/\[\[deploy\]\]/g)).toHaveLength(1);
  });

  it("refuses a change that changes nothing", () => {
    expect(() => modifyMemory(root, "peripheral/deploy.md", read("peripheral/deploy.md"))).toThrow(MemoryInputError);
  });

  it("refuses missing files and unsafe paths", () => {
    expect(() => modifyMemory(root, "peripheral/nope.md", "b")).toThrow(MemoryNotFoundError);
    expect(() => modifyMemory(root, "../x.md", "b")).toThrow(MemoryPathError);
  });
});

describe("core", () => {
  const block = "# firefly\nHow to use it.";

  it("is served as firefly's block, then the firefly's own standing rules and facts", () => {
    expect(serveCore(root, block)).toBe("# firefly\nHow to use it.\n\n## Standing rules and facts\n\nNothing saved yet.");
    modifyMemory(root, "CORE.md", "- The user is Sam.");
    expect(serveCore(root, block)).toBe("# firefly\nHow to use it.\n\n## Standing rules and facts\n\n- The user is Sam.");
  });

  it("stores only the firefly's own part, whatever the agent sends back", () => {
    // An agent that sends the whole of core back has firefly's block dropped.
    modifyMemory(root, "CORE.md", `${block}\n\n## Standing rules and facts\n\n- The user is Sam.\n- Reply briefly.`);
    expect(read("CORE.md")).toBe("- The user is Sam.\n- Reply briefly.\n");
    expect(ownCore("Nothing saved yet.")).toBe("");
    expect(ownCore("- One fact")).toBe("- One fact\n");
  });

  it("drops the title an older core opened with", () => {
    fs.writeFileSync(path.join(root, "CORE.md"), "# Core\n\n- An old fact.\n");
    expect(serveCore(root, block).endsWith("## Standing rules and facts\n\n- An old fact.")).toBe(true);
  });
});

describe("delete", () => {
  const trash = () => trashDir(home);
  beforeEach(() => {
    writeMemory(root, "peripheral/old-plan.md", "# Old plan\n", "A plan we dropped");
    writeMemory(root, "peripheral/project.md", "# Project\n\nReplaced the [[old-plan]] in May.\n", "The project");
    writeMemory(root, "peripheral/events/launch.md", "Launch.", "launch");
    linkMemory(root, "peripheral/events/launch.md", "peripheral/old-plan.md");
  });

  it("removes the file, its INDEX entry and bare link lines, and reports remaining mentions", () => {
    const result = deleteMemory(root, "peripheral/old-plan.md", trash());

    expect(listFiles(root)).not.toContain("peripheral/old-plan.md");
    expect(read("peripheral/INDEX.md")).not.toContain("old-plan");
    expect(read("peripheral/INDEX.md")).toContain("[[project]]");
    // The line link() added is gone; the heading it sat under stays.
    expect(read("peripheral/events/launch.md")).not.toContain("[[old-plan]]");
    // A mention inside a sentence is left for the agent to reword.
    expect(read("peripheral/project.md")).toContain("[[old-plan]]");

    expect(result.removedLines).toEqual([
      { index: "peripheral/INDEX.md", line: "- [[old-plan]] — A plan we dropped" },
      { index: "peripheral/events/launch.md", line: "- [[old-plan]]" },
    ]);
    expect(result.stillLinkedFrom).toEqual(["peripheral/project.md"]);
    expect(result.touched.sort()).toEqual(["peripheral/INDEX.md", "peripheral/events/launch.md"]);
  });

  it("moves the file to the trash, outside the memory, instead of destroying it", () => {
    const result = deleteMemory(root, "peripheral/old-plan.md", trash());
    expect(result.trashedTo.startsWith(trash())).toBe(true);
    expect(path.basename(result.trashedTo)).toMatch(/__peripheral__old-plan\.md$/);
    expect(fs.readFileSync(result.trashedTo, "utf8")).toBe("# Old plan\n");
    expect(trash().startsWith(root)).toBe(false);
  });

  it("never deletes CORE.md or the peripheral folder", () => {
    // Even when the peripheral folder is empty, it stays.
    for (const file of listFiles(root)) {
      if (file.startsWith("peripheral/") && file !== "peripheral/INDEX.md" && !file.endsWith("/INDEX.md")) {
        deleteMemory(root, file, trash());
      }
    }
    deleteMemory(root, "peripheral/events", trash());
    expect(() => deleteMemory(root, "peripheral", trash())).toThrow(/cannot be deleted/);
    expect(() => deleteMemory(root, "peripheral/INDEX.md", trash())).toThrow(/cannot be deleted/);
    expect(listFiles(root)).toEqual(["CORE.md", "peripheral/INDEX.md"]);
    expect(() => deleteMemory(root, "CORE.md", trash())).toThrow(/cannot be deleted/);
    expect(() => deleteMemory(root, "INDEX.md", trash())).toThrow(/cannot be deleted/);
    expect(() => deleteMemory(root, "", trash())).toThrow(/cannot be deleted/);
    expect(listFiles(root)).toContain("CORE.md");
  });

  it("deletes a folder only once it is empty", () => {
    expect(() => deleteMemory(root, "peripheral/events", trash())).toThrow(/still holds 1 item/);
    deleteMemory(root, "peripheral/events/launch.md", trash());
    const result = deleteMemory(root, "peripheral/events", trash());
    expect(result.path).toBe("peripheral/events/INDEX.md");
    expect(fs.existsSync(path.join(root, "peripheral", "events"))).toBe(false);
    expect(read("peripheral/INDEX.md")).not.toContain("[[events]]");
    expect(buildGraph(root).nodes.some((n) => n.id.includes("events"))).toBe(false);
  });

  it("refuses missing files and unsafe paths", () => {
    expect(() => deleteMemory(root, "peripheral/nope.md", trash())).toThrow(MemoryNotFoundError);
    expect(() => deleteMemory(root, "../../etc/hosts.md", trash())).toThrow(MemoryPathError);
  });
});

describe("move", () => {
  beforeEach(() => {
    writeMemory(root, "peripheral/atlas-app.md", "# Atlas\n\nLogin is in [[atlas-auth]].\n", "The Atlas app");
    writeMemory(root, "peripheral/atlas-auth.md", "# Atlas login\n", "How Atlas login works");
    writeMemory(root, "peripheral/outage.md", "Token refresh failed. See [[atlas-auth|the login notes]] and [[atlas-auth#Gotchas]].\n", "The outage");
    writeMemory(root, "peripheral/reading-list.md", "# Reading\n", "Books to read");
  });

  it("moves a memory into a folder, carrying its index entry and summary with it", () => {
    const result = moveMemory(root, "peripheral/atlas-auth.md", "peripheral/atlas");
    expect(result).toMatchObject({ from: "peripheral/atlas-auth.md", to: "peripheral/atlas/atlas-auth.md" });
    expect(listFiles(root)).toContain("peripheral/atlas/atlas-auth.md");
    expect(listFiles(root)).not.toContain("peripheral/atlas-auth.md");

    expect(read("peripheral/atlas/INDEX.md")).toBe("# Atlas\n\n- [[atlas-auth]] — How Atlas login works\n");
    expect(read("peripheral/INDEX.md")).not.toContain("[[atlas-auth]]");
    expect(read("peripheral/INDEX.md")).toContain("- [[atlas]] — How Atlas login works (folder)");
    expect(read("peripheral/atlas/atlas-auth.md")).toBe("# Atlas login\n");
    // Links elsewhere still lead to it, and nothing on the map is broken.
    expect(buildGraph(root).broken).toEqual([]);
    expect(buildGraph(root).edges).toContainEqual({
      source: "peripheral/atlas-app.md",
      target: "peripheral/atlas/atlas-auth.md",
      type: "reference",
    });
  });

  it("rewrites links when the memory is renamed, keeping aliases and headings", () => {
    const result = moveMemory(root, "peripheral/atlas-auth.md", "peripheral/atlas/login.md");
    expect(result.relinked.sort()).toEqual(["peripheral/atlas-app.md", "peripheral/outage.md"]);
    expect(read("peripheral/atlas-app.md")).toContain("Login is in [[login]].");
    expect(read("peripheral/outage.md")).toBe("Token refresh failed. See [[login|the login notes]] and [[login#Gotchas]].\n");
    expect(read("peripheral/atlas/INDEX.md")).toContain("- [[login]] — How Atlas login works");
    expect(buildGraph(root).broken).toEqual([]);
  });

  it("keeps every other link finding its memory when a rename makes a name fit two", () => {
    writeMemory(root, "peripheral/work/notes.md", "# Work notes\n", "Work notes");
    writeMemory(root, "peripheral/plan.md", "See [[notes]] and [[notes|my notes]].\n", "The plan");
    // A second "notes" would make the plan's [[notes]] fit two memories.
    const result = moveMemory(root, "peripheral/reading-list.md", "peripheral/home/notes.md");
    expect(read("peripheral/plan.md")).toBe("See [[work/notes]] and [[work/notes|my notes]].\n");
    expect(result.relinked).toContain("peripheral/plan.md");
    expect(buildGraph(root).broken).toEqual([]);
  });

  it("groups several memories into one folder", () => {
    moveMemory(root, "peripheral/atlas-app.md", "peripheral/atlas");
    moveMemory(root, "peripheral/atlas-auth.md", "peripheral/atlas");
    expect(read("peripheral/atlas/INDEX.md")).toBe(
      "# Atlas\n\n- [[atlas-app]] — The Atlas app\n- [[atlas-auth]] — How Atlas login works\n",
    );
    expect(read("peripheral/INDEX.md").match(/\[\[atlas\]\]/g)).toHaveLength(1);
    expect(read("peripheral/INDEX.md")).toContain("[[reading-list]]");
    expect(buildGraph(root).broken).toEqual([]);
  });

  it("refuses moves that would lose or break something, and changes nothing", () => {
    const before = listFiles(root);
    expect(() => moveMemory(root, "peripheral/atlas-auth.md", "peripheral/atlas-app.md")).toThrow(/already a memory/);
    expect(() => moveMemory(root, "peripheral/atlas-auth.md", "peripheral")).toThrow(/already is/);
    expect(() => moveMemory(root, "CORE.md", "peripheral")).toThrow(/stays where it is/);
    expect(() => moveMemory(root, "peripheral/INDEX.md", "peripheral/x/INDEX.md")).toThrow(MemoryInputError);
    expect(() => moveMemory(root, "peripheral/nope.md", "peripheral/atlas")).toThrow(MemoryNotFoundError);
    expect(() => moveMemory(root, "peripheral/atlas-auth.md", "../outside")).toThrow(MemoryPathError);
    expect(listFiles(root)).toEqual(before);
    expect(read("peripheral/atlas-auth.md")).toBe("# Atlas login\n");
  });
});

describe("review", () => {
  it("shows the whole memory at a glance, including what an index has missed", () => {
    writeMemory(root, "peripheral/atlas/app.md", "x", "The Atlas app");
    writeMemory(root, "peripheral/reading-list.md", "x", "Books to read");
    fs.writeFileSync(path.join(root, "peripheral", "stray.md"), "added by hand");

    const overview = memoryOverview(root);
    expect(overview).toContain("4 memories in 2 folders.");
    expect(overview).toContain("peripheral/ — 3 things");
    expect(overview).toContain("  - [[reading-list]] — Books to read");
    expect(overview).toContain("  - peripheral/stray.md (not listed in peripheral/INDEX.md)");
    expect(overview).toContain("peripheral/atlas/ — 1 things");
    expect(overview).toContain("  - [[app]] — The Atlas app");
  });
});

describe("length", () => {
  it("names long memories in a review", () => {
    writeMemory(root, "peripheral/big.md", `# Big\n\n${"word ".repeat(LONG_WORDS + 5)}\n`, "Big");
    writeMemory(root, "peripheral/small.md", "# Small\n", "Small");
    const overview = memoryOverview(root);
    expect(overview).toContain(`Long memories (over ${LONG_WORDS} words):`);
    expect(overview).toMatch(/- peripheral\/big\.md — \d+ words/);
    expect(overview).not.toMatch(/- peripheral\/small\.md — \d+ words/);
    expect(wordCount("one two\n three")).toBe(3);
  });
});

describe("MCP server", () => {
  let server: RunningServer;
  let client: Client;

  beforeEach(async () => {
    server = await startServer({ home, port: 0 });
    client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
  });
  afterEach(async () => {
    await client.close();
    await server.close();
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as Array<{ type: string; text: string }>;
    return { text: content.map((c) => c.text).join("\n"), isError: Boolean(result.isError) };
  };

  it("asks for tidying only on a change, never on a read, with the user's standing permission", async () => {
    // The write that makes a memory long is asked to split it, in that turn.
    const wrote = await call("write", { path: "peripheral/topic.md", content: "word ".repeat(LONG_WORDS + 5), summary: "A long one." });
    expect(wrote.text).toContain("so do it without asking");
    expect(wrote.text).toContain(`peripheral/topic.md is ${LONG_WORDS + 5} words, past the limit of ${LONG_WORDS}.`);
    // The activity log says a split was triggered, right after the write that caused it.
    const logged = server.sessions.events().slice(-2).map((e) => `${e.type} ${e.path}`);
    expect(logged).toEqual(["write peripheral/topic.md", "split peripheral/topic.md"]);
    // Reading asks for nothing.
    for (const path of ["peripheral/topic.md", "peripheral"]) {
      expect((await call("enlighten", { path })).text).not.toContain("To do");
    }
    // Permission is given where an agent trusts it: in core, which it is sent on connecting.
    expect(client.getInstructions()).toContain('When a firefly reply says "To do", do it in the same turn.');
  });

  it("sends core on connect, and nothing after it but answers", async () => {
    const core = client.getInstructions() ?? "";
    // firefly's own block comes first: what firefly is, and how to find and save.
    expect(core.startsWith("# firefly")).toBe(true);
    expect(core).not.toContain("name: firefly");
    expect(core).toContain("firefly is your memory, and your only one.");
    expect(core).toContain("## Finding a memory");
    expect(core).toContain("## Saving a memory");
    expect(core).not.toMatch(/claude/i);
    // Then this firefly's own standing rules and facts.
    expect(core.endsWith("## Standing rules and facts\n\nNothing saved yet.")).toBe(true);
    // There is no ritual: nothing is loaded before each reply.
    expect(core).not.toMatch(/before every reply/i);

    // Reading core again returns exactly what was sent.
    expect((await call("enlighten", { path: "CORE.md" })).text).toBe(core);
    // For a harness that drops what a server sends on connect, one tool says where core is.
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === "enlighten")!.description).toContain('call enlighten("CORE.md") first');

    // No reply carries a reminder, whatever the session has or has not read.
    const fresh = new Client({ name: "fresh", version: "1" });
    await fresh.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    const wrote = await fresh.callTool({ name: "write", arguments: { path: "peripheral/a.md", content: "x", summary: "a" } });
    const said = (wrote.content as Array<{ text: string }>).map((c) => c.text).join("\n");
    expect(said).toBe("Created peripheral/a.md (1 word).\nAdded to peripheral/INDEX.md: - [[a]] — a");
    expect((await call("enlighten", { path: "peripheral/a.md" })).text).toBe("x");
    await fresh.close();
  });

  it("serves a change to core to every session that connects after it", async () => {
    const core = client.getInstructions() ?? "";
    const changed = await call("modify", { path: "CORE.md", content: core.replace("Nothing saved yet.", "- The user is Sam.") });
    expect(changed.isError).toBe(false);
    expect(read("CORE.md")).toBe("- The user is Sam.\n");

    const later = new Client({ name: "later", version: "1" });
    await later.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    expect(later.getInstructions()).toBe(core.replace("Nothing saved yet.", "- The user is Sam."));
    await later.close();
    // Core is not listed anywhere and cannot be made twice.
    expect((await call("write", { path: "CORE.md", content: "x", summary: "core" })).isError).toBe(true);
  });

  it("exposes eight tools, all of them about memory", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["delete", "enlighten", "modify", "move", "review", "rewind", "search", "write"]);
  });

  it("runs a full session: look, write, find, change", async () => {
    expect((await call("enlighten", { path: "peripheral" })).text).toContain("This list is empty");

    const written = await call("write", {
      path: "peripheral/auth-system.md",
      content: "# Auth\n\nSessions expire after 24h.\n",
      summary: "How login works",
    });
    expect(written.isError).toBe(false);
    expect(written.text).toContain("Added to peripheral/INDEX.md: - [[auth-system]] — How login works");

    // The list gives the path to call next.
    const list = await call("enlighten", { path: "peripheral" });
    expect(list.text).toContain("peripheral/auth-system.md — How login works");
    // The old top-level INDEX.md leads to the same list, so an agent used to it is not stopped.
    expect((await call("enlighten", { path: "INDEX.md" })).text).toContain("peripheral/auth-system.md — How login works");

    // write() only creates: a second write to the same path is refused and points to modify().
    const again = await call("write", { path: "peripheral/auth-system.md", content: "gone", summary: "How login works" });
    expect(again.isError).toBe(true);
    expect(again.text).toContain('modify("peripheral/auth-system.md", content)');
    expect(read("peripheral/auth-system.md")).toContain("Sessions expire after 24h.");

    // A path that names no folder lands in peripheral.
    expect((await call("write", { path: "notes.md", content: "n", summary: "Notes" })).text).toContain("Created peripheral/notes.md");
  });

  it("lets an agent modify and delete, and lets a person do the same from the map", async () => {
    await call("write", { path: "peripheral/plan.md", content: "# Plan\n\nShip in May.\n", summary: "The plan" });
    await call("write", { path: "peripheral/notes.md", content: "See [[plan]] for dates.\n", summary: "Notes" });

    const modified = await call("modify", { path: "peripheral/plan.md", content: "# Plan\n\nShip in June.\n" });
    expect(modified.isError).toBe(false);
    // The reply confirms the change, with the size before and after, without sending the memory back.
    expect(modified.text).toBe("Updated peripheral/plan.md (5 words, was 5 words).");
    // modify() never makes a memory: it says to use write().
    const missing = await call("modify", { path: "peripheral/nope.md", content: "x" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("call write(path, content, summary)");

    const deleted = await call("delete", { path: "peripheral/plan.md" });
    expect(deleted.isError).toBe(false);
    expect(deleted.text).toContain("Removed from peripheral/INDEX.md: - [[plan]] — The plan");
    expect(deleted.text).toContain("Still linked from: peripheral/notes.md");
    expect((await call("delete", { path: "CORE.md" })).isError).toBe(true);
    expect((await call("enlighten", { path: "peripheral/plan.md" })).isError).toBe(true);

    // The same two actions from the map are logged as the person's, not an agent's.
    const put = await fetch(`${server.url}/api/file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "peripheral/notes.md", content: "Dates moved to June.\n" }),
    });
    expect(put.status).toBe(200);
    expect(read("peripheral/notes.md")).toBe("Dates moved to June.\n");
    const create = await fetch(`${server.url}/api/file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "peripheral/brand-new.md", content: "x" }),
    });
    expect(create.status).toBe(404);
    expect((await fetch(`${server.url}/api/file?path=CORE.md`, { method: "DELETE" })).status).toBe(400);
    expect((await fetch(`${server.url}/api/file?path=peripheral/notes.md`, { method: "DELETE" })).status).toBe(200);
    expect(listFiles(root)).toEqual(["CORE.md", "peripheral/INDEX.md"]);

    const log = server.sessions.events().map((e) => `${e.session ? "agent" : (e.actor ?? "outside")} ${e.type} ${e.path ?? ""}`.trim());
    expect(log).toEqual([
      "agent session-start",
      "agent write peripheral/plan.md",
      "agent write peripheral/notes.md",
      "agent modify peripheral/plan.md",
      "agent delete peripheral/plan.md",
      "user modify peripheral/notes.md",
      "user delete peripheral/notes.md",
    ]);

    // None of firefly's own changes are mistaken for edits made outside it.
    await new Promise((r) => setTimeout(r, 500));
    expect(server.sessions.events().some((e) => e.type === "external-edit")).toBe(false);
  });

  it("reads a memory whose path is not quite right, and says where it is", async () => {
    await call("write", { path: "peripheral/home/kitchen/oven.md", content: "Runs hot.", summary: "Oven" });
    await call("write", { path: "peripheral/home/notes.md", content: "Home notes.", summary: "Home notes" });
    await call("write", { path: "peripheral/work/notes.md", content: "Work notes.", summary: "Work notes" });

    // Without the folders above it.
    const folder = await call("enlighten", { path: "home" });
    expect(folder.isError).toBe(false);
    expect(folder.text).toContain("peripheral/home/kitchen/ — Oven");
    expect(folder.text).toContain("This is peripheral/home/INDEX.md.");
    // Without ".md", and without both.
    const bare = await call("enlighten", { path: "peripheral/home/kitchen/oven" });
    expect(bare.text.startsWith("Runs hot.")).toBe(true);
    expect(bare.text).toContain("This is peripheral/home/kitchen/oven.md.");
    expect((await call("enlighten", { path: "oven" })).text).toContain("This is peripheral/home/kitchen/oven.md.");
    // The session's trail records the memory that was really read.
    expect(server.sessions.events().filter((e) => e.type === "enlighten").map((e) => e.path)).toContain("peripheral/home/kitchen/oven.md");

    // A right path is read as before, with no note about where it is.
    expect((await call("enlighten", { path: "peripheral/home/kitchen/oven.md" })).text).not.toContain("This is ");
    // A name that fits two memories is not guessed at: both are offered.
    const two = await call("enlighten", { path: "notes" });
    expect(two.isError).toBe(true);
    expect(two.text).toContain("peripheral/home/notes.md");
    expect(two.text).toContain("peripheral/work/notes.md");
    // A name that fits nothing is still an error.
    expect((await call("enlighten", { path: "peripheral/home/garage.md" })).isError).toBe(true);
  });

  it("points to the lists when a search finds nothing, and keeps no list above peripheral", async () => {
    const miss = await call("search", { query: "zzqx" });
    expect(miss.text).toContain('No memory matches "zzqx". Do not search again.');
    expect(miss.text).toContain('call enlighten("peripheral")');
    expect(miss.text).toContain("nothing is saved on this: say so, and do not guess");
    expect(fs.existsSync(path.join(root, "INDEX.md"))).toBe(false);
  });

  it("searches memories by their words, and logs the search", async () => {
    await call("enlighten", { path: "INDEX.md" });
    await call("enlighten", { path: "CORE.md" });
    await call("write", { path: "peripheral/example_memory.md", content: "# Release\nWe deploy every Friday at noon.\n", summary: "How releases go" });
    await call("write", { path: "peripheral/example_folder/other.md", content: "# Team\nThe deploy is run by two people.\n", summary: "Who is on the team" });

    // The index line says nothing about Friday; the search finds it anyway, best match first.
    const found = await call("search", { query: "Friday deploy" });
    expect(found.text).toContain('2 memories match "Friday deploy", best first:');
    expect(found.text.indexOf("peripheral/example_memory.md — We deploy every Friday at noon.")).toBeGreaterThan(0);
    expect(found.text.indexOf("example_memory.md")).toBeLessThan(found.text.indexOf("example_folder/other.md"));
    expect(found.text).not.toContain("INDEX.md");
    expect(found.text).not.toContain("To do");

    expect((await call("search", { query: "zebra" })).text).toContain('No memory matches "zebra"');
    expect((await call("search", { query: "  " })).text).toContain("needs at least one word");
    expect(keywordSearch(root, "FRIDAY").hits.map((hit) => hit.path)).toEqual(["peripheral/example_memory.md"]);

    const searches = server.sessions.events().filter((e) => e.type === "search");
    expect(searches.map((e) => e.query)).toEqual(["Friday deploy", "zebra"]);
    expect(searches[0]!.path).toBeUndefined();
  });

  it("asks for a review after enough new memories, and lets the agent sort by what belongs together", async () => {
    await call("enlighten", { path: "INDEX.md" });
    await call("enlighten", { path: "CORE.md" });
    const names = [
      "atlas-app", "atlas-auth", "atlas-pricing", "reading-list", "team",
      "writing-style", "deploy", "tooling", "billing", "newsletter",
    ];
    const replies = [];
    for (const name of names) {
      replies.push(await call("write", { path: `peripheral/${name}.md`, content: `# ${name}\n`, summary: `About ${name}` }));
    }
    // Nothing is said until there is enough to sort; then every new memory says so until it is reviewed.
    expect(replies.slice(0, 9).every((r) => !r.text.includes("review"))).toBe(true);
    expect(replies[9]!.text).toContain("a memory review is due: 10 new memories have been saved since the last one.");
    expect(replies[9]!.text).toContain("To do in this turn, after the user's request");
    const ninth = await call("write", { path: "peripheral/clients.md", content: "x", summary: "Clients" });
    expect(ninth.text).toContain("a memory review is due: 11 new memories");
    // Replacing a memory adds nothing to sort, so it says nothing.
    expect((await call("modify", { path: "peripheral/clients.md", content: "y" })).text).not.toContain("review is due");

    // A new session hears nothing when it opens: firefly asks only on a change.
    const later = new Client({ name: "later", version: "1" });
    await later.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    const text = async (name: string, args: Record<string, unknown>) =>
      ((await later.callTool({ name, arguments: args })).content as Array<{ text: string }>).map((c) => c.text).join("\n");
    expect(await text("enlighten", { path: "INDEX.md" })).not.toContain("review is due");
    expect(await text("enlighten", { path: "CORE.md" })).not.toContain("review is due");

    // The review shows everything, says how to sort, and never names a size limit.
    const overview = await text("review", {});
    expect(overview).toContain("12 memories in 1 folder."); // eleven new ones and CORE.md
    expect(overview).toContain("- [[atlas-pricing]] — About atlas-pricing");
    expect(overview).toContain("Leave unrelated memories where they are.");

    // The agent groups the three that belong together and leaves the rest.
    for (const name of ["atlas-app", "atlas-auth", "atlas-pricing"]) {
      expect(await text("move", { from: `peripheral/${name}.md`, to: "peripheral/atlas" })).toContain(`→ peripheral/atlas/${name}.md.`);
    }
    expect(read("peripheral/atlas/INDEX.md").match(/^- /gm)).toHaveLength(3);
    expect(read("peripheral/INDEX.md").match(/^- /gm)).toHaveLength(9); // eight loose memories and the atlas folder
    expect(buildGraph(root).broken).toEqual([]);

    // Once reviewed, firefly stops asking until more has been saved.
    expect(await text("enlighten", { path: "CORE.md" })).not.toContain("review is due");
    expect(server.sessions.events().filter((e) => e.type === "review" || e.type === "move").map((e) => e.type)).toEqual([
      "review", "move", "move", "move",
    ]);
    await new Promise((r) => setTimeout(r, 400));
    expect(server.sessions.events().some((e) => e.type === "external-edit")).toBe(false);
    await later.close();
  });

  it("returns tool errors, not crashes, for bad input", async () => {
    const escape = await call("enlighten", { path: "../../etc/passwd" });
    expect(escape.isError).toBe(true);
    expect(escape.text).toContain("inside the memory folder");

    const missing = await call("enlighten", { path: "peripheral/nope.md" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("Nearest paths");

    const noSummary = await call("write", { path: "peripheral/new.md", content: "x", summary: "  " });
    expect(noSummary.isError).toBe(true);
    expect(noSummary.text).toContain("one-line summary");
  });

  it("tells the agent where a memory's links lead and what links to it, and never saves that note", async () => {
    await call("write", { path: "peripheral/a.md", content: "# A\nSee [[b]] and [[ghost]].\n", summary: "a" });
    await call("write", { path: "peripheral/b.md", content: "# B\n", summary: "b" });
    await call("write", { path: "peripheral/c.md", content: "Also [[b]].\n", summary: "c" });

    const b = await call("enlighten", { path: "peripheral/b.md" });
    expect(b.text).toBe("# B\n\nNot part of the memory, added by firefly:\nLinked from: peripheral/a.md, peripheral/c.md");
    const a = await call("enlighten", { path: "peripheral/a.md" });
    expect(a.text).toContain("Links to: peripheral/b.md");
    expect(a.text).not.toContain("Linked from");
    // Lists and core are lists of links already: nothing is added to them.
    expect((await call("enlighten", { path: "peripheral" })).text).not.toContain("added by firefly");
    // A memory with no links in or out reads as it is.
    await call("write", { path: "peripheral/d.md", content: "Alone.\n", summary: "d" });
    expect((await call("enlighten", { path: "peripheral/d.md" })).text).toBe("Alone.\n");

    // An agent that sends back everything it read does not save firefly's note.
    await call("modify", { path: "peripheral/b.md", content: `${b.text.replace("# B", "# B\nMore.")}` });
    expect(read("peripheral/b.md")).toBe("# B\nMore.\n");
    // A memory that only mentions the words keeps them.
    await call("modify", { path: "peripheral/d.md", content: "Not part of the memory, added by firefly:\nsomething else" });
    expect(read("peripheral/d.md")).toBe("Not part of the memory, added by firefly:\nsomething else");
  });

  it("serves a memory to the reader with its links resolved, without lighting it", async () => {
    await call("write", { path: "peripheral/a.md", content: "See [[CORE]] and [[ghost]].", summary: "a" });
    const res = await fetch(`${server.url}/api/file?path=${encodeURIComponent("peripheral/a.md")}`);
    expect(await res.json()).toEqual({
      path: "peripheral/a.md",
      content: "See [[CORE]] and [[ghost]].",
      links: { CORE: "CORE.md", ghost: null },
      linkedFrom: [],
    });
    expect(server.sessions.events().some((e) => e.type === "enlighten")).toBe(false);

    expect((await fetch(`${server.url}/api/file?path=${encodeURIComponent("../../etc/passwd")}`)).status).toBe(404);
    expect((await fetch(`${server.url}/api/file?path=peripheral/nope.md`)).status).toBe(404);
  });

  it("does not send a memory back after an edit, and asks for a long one to be split", async () => {
    const body = `# Topic\n\n## First\n\n${"alpha ".repeat(LONG_WORDS + 50)}\n\n## Second\n\nbeta\n`;
    const created = await call("write", { path: "peripheral/topic.md", content: "# Topic\n\nShort.\n", summary: "A topic" });
    expect(created.text).toContain("Created peripheral/topic.md (3 words).");
    expect(created.text).not.toContain("Short.");
    expect(created.text).not.toContain("is long");

    // A write that takes a memory past the length is kept whole: firefly asks the agent to split it.
    const grown = await call("modify", { path: "peripheral/topic.md", content: body });
    expect(grown.isError).toBe(false);
    expect(grown.text).not.toContain("alpha alpha");
    expect(grown.text).toMatch(/peripheral\/topic\.md is \d+ words, past the/);
    expect(grown.text).toContain('delete("peripheral/topic.md")');
    expect(grown.text).toContain("write() each part as its own memory in peripheral/");
    expect(grown.text).toContain("Do not make a new folder.");
    // firefly never splits a memory by itself.
    expect((await call("enlighten", { path: "peripheral/topic.md" })).isError).toBe(false);
    expect((await call("enlighten", { path: "peripheral/first.md" })).isError).toBe(true);

    // An edit says the same. Reading it does not: firefly asks only when memory changes.
    const edited = await call("modify", { path: "peripheral/topic.md", content: body.replace("beta", "gamma") });
    expect(edited.text).toMatch(/Updated peripheral\/topic\.md \(\d+ words, was \d+ words\)\./);
    expect(edited.text).not.toContain("alpha alpha");
    expect(edited.text).toContain('delete("peripheral/topic.md")');
    expect((await call("enlighten", { path: "peripheral/topic.md" })).text).not.toContain("past the");
    // Nor does an index.
    expect((await call("enlighten", { path: "peripheral" })).text).not.toContain("past the");

    // Splitting is the agent's to do, by writing the chunks itself: there is no tool that does it.
    await call("write", { path: "peripheral/topic-first.md", content: "# First\n\nalpha\n", summary: "The first part of the topic" });
    await call("write", { path: "peripheral/topic-second.md", content: "# Second\n\ngamma\n", summary: "The second part of the topic" });
    await call("delete", { path: "peripheral/topic.md" });
    const index = (await call("enlighten", { path: "peripheral" })).text;
    expect(index).toContain("peripheral/topic-first.md — The first part of the topic");
    expect(index).toContain("peripheral/topic-second.md — The second part of the topic");
    expect(index).not.toContain("peripheral/topic.md");
    expect((await call("review", {})).text).not.toContain("Long memories");
  });

  it("asks for subfolders when an index grows long, and never refuses a write", async () => {
    // Each entry adds about a dozen words to the folder's index.
    const summary = "what this one memory is about, in a line of ordinary length";
    let crossed: string | undefined;
    for (let i = 1; i <= 40; i++) {
      const reply = await call("write", { path: `peripheral/things/memory-${i}.md`, content: "x\n", summary: `Memory ${i}: ${summary}` });
      if (!crossed && reply.text.includes("The list in peripheral/things/ is ")) crossed = reply.text;
    }
    // The write that makes the index long says so, and asks for subfolders.
    expect(crossed).toBeDefined();
    expect(crossed).toContain('move("peripheral/things/example_memory.md", "peripheral/things/example_folder")');
    expect(crossed).toContain("Leave a memory where it is if it fits no group.");
    // A long index never turns a write away.
    const extra = await call("write", { path: "peripheral/things/one-more.md", content: "x\n", summary: "One more memory in the full folder" });
    expect(extra.isError).toBe(false);
    expect(extra.text).toContain("Created peripheral/things/one-more.md");
    // The next write into it says so again. Reading that index does not, and a review lists it.
    expect(extra.text).toMatch(/The list in peripheral\/things\/ is \d+ words, past the/);
    expect((await call("enlighten", { path: "peripheral/things" })).text).not.toContain("past the");
    const review = await call("review", {});
    expect(review.text).toContain(`Long indexes (over ${LONG_INDEX_WORDS} words):`);
    expect(review.text).toMatch(/- peripheral\/things\/INDEX\.md — \d+ words/);
    // It is asked for sooner than a memory would be: an index's threshold is the lower one.
    expect(LONG_INDEX_WORDS).toBeLessThan(LONG_WORDS);
    expect(crossed).toContain(`past the limit of ${LONG_INDEX_WORDS}`);

    // Moving a group into a subfolder shortens it, and the note goes away.
    for (let i = 1; i <= 38; i++) await call("move", { from: `peripheral/things/memory-${i}.md`, to: "peripheral/things/group" });
    expect((await call("enlighten", { path: "peripheral/things" })).text).not.toContain("past the");
    expect((await call("review", {})).text).not.toContain("- peripheral/things/INDEX.md —");
  });

  it("tells the agent about links left broken, so it can rewire them", async () => {
    await call("write", { path: "peripheral/plan.md", content: "# Plan\n", summary: "The plan" });
    // A link to something that was never there is named on the write that makes it.
    const made = await call("write", { path: "peripheral/notes.md", content: "Dates are in [[plan]]. Budget is in [[budget]].\n", summary: "Notes" });
    expect(made.text).toContain("peripheral/notes.md links to [[budget]], which does not exist");
    expect(made.text).not.toContain("[[plan]]");

    // The user deletes a memory from the map: no agent was told.
    expect((await fetch(`${server.url}/api/file?path=peripheral/plan.md`, { method: "DELETE" })).status).toBe(200);

    // Reading a memory that linked to it says nothing; the next edit of it does.
    expect((await call("enlighten", { path: "peripheral/notes.md" })).text).not.toContain("To do");
    const read = await call("modify", { path: "peripheral/notes.md", content: "The dates are in [[plan]]. Budget is in [[budget]].\n" });
    expect(read.text).toContain("links to [[plan]], [[budget]], which do not exist");
    expect(read.text).toContain("so each link points at the memory it now means, or is gone");
    // A review lists every one.
    const review = await call("review", {});
    expect(review.text).toContain("Broken links:");
    expect(review.text).toContain("- peripheral/notes.md links to [[plan]], [[budget]], which do not exist");

    // Rewiring clears it.
    const fixed = await call("modify", { path: "peripheral/notes.md", content: "No dates yet.\n" });
    expect(fixed.text).not.toContain("which do");
    expect((await call("enlighten", { path: "peripheral/notes.md" })).text).not.toContain("not exist");
    expect((await call("review", {})).text).not.toContain("Broken links:");
  });

  it("reports which version is running", async () => {
    const info = (await (await fetch(`${server.url}/api/info`)).json()) as any;
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("describes how to connect an agent", async () => {
    const info = (await (await fetch(`${server.url}/api/connect`)).json()) as any;
    expect(info.mcpUrl).toBe(server.mcpUrl);
    // The steps are the same for every agent: nothing agent-specific is offered.
    expect(Object.keys(info).sort()).toEqual(["json", "mcpUrl"]);
    expect((await fetch(`${server.url}/api/connect/claude-code`, { method: "POST" })).status).toBe(404);
    expect(JSON.parse(info.json).mcpServers.firefly).toEqual({ type: "http", url: server.mcpUrl });
  });

  it("refuses requests from other websites and unknown sessions", async () => {
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } };
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };

    const foreign = await fetch(server.mcpUrl, { method: "POST", headers: { ...headers, origin: "https://evil.example" }, body: JSON.stringify(init) });
    expect(foreign.status).toBe(403);

    const stale = await fetch(server.mcpUrl, { method: "POST", headers: { ...headers, "mcp-session-id": "gone" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
    expect(stale.status).toBe(404);
  });
});
