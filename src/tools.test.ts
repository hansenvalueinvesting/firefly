import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { dayOf } from "./dates.js";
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
  editMemory,
  moveMemory,
  ownCore,
  readMemory,
  renderIndex,
  serveCore,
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
    expect(readMemory(root, "peripheral")).toMatchObject({ path: "peripheral/peripheral.md" });
    expect(readMemory(root, "").path).toBe("peripheral/peripheral.md");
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
  it("creates a file and links it from its folder's memory", () => {
    const result = writeMemory(root, "peripheral/auth-system.md", "# Auth\n", "How login works");
    expect(result.created).toBe(true);
    expect(result.indexLines).toEqual([
      { index: "peripheral/peripheral.md", line: "- [[auth-system]] — How login works" },
    ]);
    expect(read("peripheral/peripheral.md")).toBe("# Peripheral\n\n- [[auth-system]] — How login works\n");
  });

  it("describes a new memory by its heading or first line when no words are given", () => {
    writeMemory(root, "peripheral/wifi.md", "# Home wifi\nThe password is on the router.\n");
    writeMemory(root, "peripheral/plain.md", "Just one line of text about the plants on the balcony and how often they need water.\n");
    writeMemory(root, "peripheral/empty-note.md", "");
    const list = read("peripheral/peripheral.md");
    expect(list).toContain("- [[wifi]] — Home wifi\n");
    expect(list).toContain("- [[plain]] — Just one line of text about the plants on the balcony and…\n");
    expect(list).toContain("- [[empty-note]] — Empty note\n");
  });

  it("adds one link line for a new memory and none for an update", () => {
    writeMemory(root, "peripheral/x.md", "one", "A thing");
    const update = writeMemory(root, "peripheral/x.md", "two");
    expect(update).toMatchObject({ created: false, indexLines: [], content: "two" });
    expect(read("peripheral/peripheral.md").match(/\[\[x\]\]/g)).toHaveLength(1);
  });

  it("does not add a second link line when the folder's memory already links the file", () => {
    fs.writeFileSync(path.join(root, "peripheral/peripheral.md"), "# Peripheral\n\n- [[notes]] — mine\n");
    const result = writeMemory(root, "peripheral/notes.md", "n", "Some notes");
    expect(result.indexLines).toEqual([]);
  });

  it("creates missing folders with their own memory and links them from the parent", () => {
    const result = writeMemory(root, "peripheral/events/2026-launch.md", "Launched.", "The 2026 launch");
    expect(read("peripheral/events/events.md")).toBe("# Events\n\n- [[2026-launch]] — The 2026 launch\n");
    expect(read("peripheral/peripheral.md")).toContain("- [[events]] — Events");
    expect(result.newFolders).toEqual(["peripheral/events"]);
    expect(result.indexLines.map((l) => l.index)).toEqual(["peripheral/peripheral.md", "peripheral/events/events.md"]);

    const graph = buildGraph(root);
    expect(graph.broken).toEqual([]);
    expect(graph.nodes.some((n) => n.missing)).toBe(false);
  });

  it("uses a path in the index line when the file name is not unique", () => {
    writeMemory(root, "peripheral/events/launch.md", "a", "Launch event");
    const result = writeMemory(root, "peripheral/archive/launch.md", "b", "Old launch");
    expect(result.indexLines.at(-1)).toEqual({
      index: "peripheral/archive/archive.md",
      line: "- [[archive/launch]] — Old launch",
    });
  });

  it("overwrites CORE.md without touching the index", () => {
    const result = writeMemory(root, "CORE.md", "# Core\n\n- Alex prefers TypeScript\n");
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
    expect(() => createMemory(root, "peripheral/x.md", "two", "A thing")).toThrow(/remember\("peripheral\/x\.md", content\)/);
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
    const list = renderIndex(root, read("peripheral/peripheral.md"), "peripheral/peripheral.md");
    expect(list).toContain("peripheral/auth-system.md — login");
    expect(list).toContain("peripheral/events/ — Events");
    expect(list).not.toContain("[[");
    expect(list).not.toContain("(folder)");
    // The file on disk keeps its links, for the map and for anyone who opens it.
    expect(read("peripheral/peripheral.md")).toContain("- [[auth-system]] — login");
  });

  it("says so when a folder is empty", () => {
    expect(renderIndex(root, read("peripheral/peripheral.md"), "peripheral/peripheral.md")).toContain("Nothing is saved in this folder yet.");
  });

  it("lists what a folder's memory does not link, so nothing is out of reach", () => {
    writeMemory(root, "peripheral/linked.md", "x", "linked");
    fs.mkdirSync(path.join(root, "peripheral", "loose"));
    fs.writeFileSync(path.join(root, "peripheral", "by-hand.md"), "made outside firefly");
    fs.writeFileSync(path.join(root, "peripheral", "loose", "deep.md"), "also by hand");
    const list = renderIndex(root, read("peripheral/peripheral.md"), "peripheral/peripheral.md");
    expect(list).toContain("peripheral/linked.md — linked");
    expect(list).toContain("Also in this folder:\nperipheral/by-hand.md\nperipheral/loose/");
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
    expect(read("peripheral/peripheral.md").match(/\[\[deploy\]\]/g)).toHaveLength(1);
  });

  it("refuses a change that changes nothing", () => {
    expect(() => modifyMemory(root, "peripheral/deploy.md", read("peripheral/deploy.md"))).toThrow(MemoryInputError);
  });

  it("refuses missing files and unsafe paths", () => {
    expect(() => modifyMemory(root, "peripheral/nope.md", "b")).toThrow(MemoryNotFoundError);
    expect(() => modifyMemory(root, "../x.md", "b")).toThrow(MemoryPathError);
  });
});

describe("edit (modify for agents)", () => {
  const ellis = "# Ellis\n\nGirlfriend since 2024.\n\n- Birthday: 14 June.\n- Loves hiking.\n";
  beforeEach(() => {
    writeMemory(root, "peripheral/people/ellis.md", ellis, "Ellis");
  });

  it("replaces part of a line and leaves the rest as it was", () => {
    const result = editMemory(root, "peripheral/people/ellis.md", "14 June", "15 June");
    expect(read("peripheral/people/ellis.md")).toBe(ellis.replace("14 June", "15 June"));
    expect(result.was).toBe(ellis);
    expect(result.loose).toBe(false);
  });

  it("replaces several lines at once", () => {
    editMemory(root, "peripheral/people/ellis.md", "- Birthday: 14 June.\n- Loves hiking.", "- Birthday: 14 June, born 1999.");
    expect(read("peripheral/people/ellis.md")).toBe("# Ellis\n\nGirlfriend since 2024.\n\n- Birthday: 14 June, born 1999.\n");
  });

  it("deletes a line without leaving an empty one", () => {
    editMemory(root, "peripheral/people/ellis.md", "- Birthday: 14 June.", "");
    expect(read("peripheral/people/ellis.md")).toBe("# Ellis\n\nGirlfriend since 2024.\n\n- Loves hiking.\n");
    editMemory(root, "peripheral/people/ellis.md", "- Loves hiking.\n", "");
    expect(read("peripheral/people/ellis.md")).toBe("# Ellis\n\nGirlfriend since 2024.\n");
  });

  it("adds at the end when old_text is empty, or after the line given", () => {
    editMemory(root, "peripheral/people/ellis.md", "", "- Favourite food: Thai.");
    expect(read("peripheral/people/ellis.md")).toBe(`${ellis}- Favourite food: Thai.\n`);
    editMemory(root, "peripheral/people/ellis.md", "- Birthday: 14 June.", "- Birthday: 14 June.\n- Lives in Leeds.");
    expect(read("peripheral/people/ellis.md")).toContain("- Birthday: 14 June.\n- Lives in Leeds.\n- Loves hiking.");
  });

  it("refuses old_text that is in the memory more than once, and changes nothing", () => {
    expect(() => editMemory(root, "peripheral/people/ellis.md", "- ", "* ")).toThrow(/2 times/);
    expect(read("peripheral/people/ellis.md")).toBe(ellis);
  });

  it("refuses old_text that is not there, and shows the closest line", () => {
    expect(() => editMemory(root, "peripheral/people/ellis.md", "- Birthday: 4 July.", "x")).toThrow(
      /old_text is not in "peripheral\/people\/ellis\.md", so nothing changed\. The closest line is:\n- Birthday: 14 June\./,
    );
    expect(() => editMemory(root, "peripheral/people/ellis.md", "Loves hiking.", "Loves hiking.")).toThrow(/nothing changed/);
    expect(() => editMemory(root, "peripheral/people/ellis.md", "", "")).toThrow(MemoryInputError);
    expect(() => editMemory(root, "peripheral/people/nope.md", "a", "b")).toThrow(MemoryNotFoundError);
    expect(read("peripheral/people/ellis.md")).toBe(ellis);
  });

  it("finds whole lines copied with different spacing", () => {
    const result = editMemory(root, "peripheral/people/ellis.md", "-  Loves hiking.  \n", "- Loves climbing.");
    expect(result.loose).toBe(true);
    expect(read("peripheral/people/ellis.md")).toBe(ellis.replace("hiking", "climbing"));
  });

  it("finds a folder memory's link line as enlighten shows it", () => {
    writeMemory(root, "peripheral/people/sam.md", "# Sam\n", "Sam");
    const shown = renderIndex(root, read("peripheral/people/people.md"), "peripheral/people/people.md");
    expect(shown).toContain("peripheral/people/sam.md — Sam");
    editMemory(root, "peripheral/people/people.md", "peripheral/people/sam.md — Sam", "- [[sam]] — Sam, Alex's brother");
    expect(read("peripheral/people/people.md")).toContain("- [[sam]] — Sam, Alex's brother\n");
    expect(read("peripheral/people/people.md")).toContain("- [[ellis]] — Ellis");
  });

  it("changes only core's own part", () => {
    editMemory(root, "CORE.md", "", "- The user is Sam.");
    expect(read("CORE.md")).toBe("- The user is Sam.\n");
    editMemory(root, "CORE.md", "Sam", "Alex");
    expect(read("CORE.md")).toBe("- The user is Alex.\n");
    expect(() => editMemory(root, "CORE.md", "## remember: save a memory", "x")).toThrow(/Only the part under "Standing rules and facts" can be changed/);
  });
});

describe("core", () => {
  it("is served as the firefly's own standing rules and facts, under their heading", () => {
    expect(serveCore(root)).toBe("## Standing rules and facts\n\nNothing saved yet.");
    modifyMemory(root, "CORE.md", "- The user is Sam.");
    expect(serveCore(root)).toBe("## Standing rules and facts\n\n- The user is Sam.");
  });

  it("stores only what core holds, whatever the agent sends back", () => {
    // An agent that sends core back as it read it has the heading, and anything before it, dropped.
    modifyMemory(root, "CORE.md", "# firefly\nHow to use it.\n\n## Standing rules and facts\n\n- The user is Sam.\n- Reply briefly.");
    expect(read("CORE.md")).toBe("- The user is Sam.\n- Reply briefly.\n");
    expect(ownCore("Nothing saved yet.")).toBe("");
    expect(ownCore("- One fact")).toBe("- One fact\n");
  });

  it("drops the title an older core opened with", () => {
    fs.writeFileSync(path.join(root, "CORE.md"), "# Core\n\n- An old fact.\n");
    expect(serveCore(root)).toBe("## Standing rules and facts\n\n- An old fact.");
  });
});

describe("delete", () => {
  beforeEach(() => {
    writeMemory(root, "peripheral/old-plan.md", "# Old plan\n", "A plan we dropped");
    writeMemory(root, "peripheral/project.md", "# Project\n\nReplaced the [[old-plan]] in May.\n", "The project");
    writeMemory(root, "peripheral/events/launch.md", "Launch.", "launch");
    linkMemory(root, "peripheral/events/launch.md", "peripheral/old-plan.md");
  });

  it("removes the file, its folder's link line and bare link lines, and reports remaining mentions", () => {
    const result = deleteMemory(root, "peripheral/old-plan.md");

    expect(listFiles(root)).not.toContain("peripheral/old-plan.md");
    expect(read("peripheral/peripheral.md")).not.toContain("old-plan");
    expect(read("peripheral/peripheral.md")).toContain("[[project]]");
    // The line link() added is gone; the heading it sat under stays.
    expect(read("peripheral/events/launch.md")).not.toContain("[[old-plan]]");
    // A mention inside a sentence is left for the agent to reword.
    expect(read("peripheral/project.md")).toContain("[[old-plan]]");

    expect(result.removedLines).toEqual([
      { index: "peripheral/events/launch.md", line: "- [[old-plan]]" },
      { index: "peripheral/peripheral.md", line: "- [[old-plan]] — A plan we dropped" },
    ]);
    expect(result.stillLinkedFrom).toEqual(["peripheral/project.md"]);
    expect(result.touched.sort()).toEqual(["peripheral/events/launch.md", "peripheral/peripheral.md"]);
  });

  it("never deletes CORE.md or the peripheral folder", () => {
    // Even when the peripheral folder is empty, it stays.
    for (const file of listFiles(root)) {
      if (file.startsWith("peripheral/") && !/(^|\/)([^/]+)\/\2\.md$/.test(file)) {
        deleteMemory(root, file);
      }
    }
    deleteMemory(root, "peripheral/events");
    expect(() => deleteMemory(root, "peripheral")).toThrow(/cannot be deleted/);
    expect(() => deleteMemory(root, "peripheral/peripheral.md")).toThrow(/cannot be deleted/);
    expect(listFiles(root)).toEqual(["CORE.md", "peripheral/peripheral.md"]);
    expect(() => deleteMemory(root, "CORE.md")).toThrow(/cannot be deleted/);
    expect(() => deleteMemory(root, "")).toThrow(/cannot be deleted/);
    expect(listFiles(root)).toContain("CORE.md");
  });

  it("deletes a folder only once it is empty", () => {
    expect(() => deleteMemory(root, "peripheral/events")).toThrow(/still holds 1 item/);
    deleteMemory(root, "peripheral/events/launch.md");
    const result = deleteMemory(root, "peripheral/events");
    expect(result.path).toBe("peripheral/events/events.md");
    expect(fs.existsSync(path.join(root, "peripheral", "events"))).toBe(false);
    expect(read("peripheral/peripheral.md")).not.toContain("[[events]]");
    expect(buildGraph(root).nodes.some((n) => n.id.includes("events"))).toBe(false);
  });

  it("refuses missing files and unsafe paths", () => {
    expect(() => deleteMemory(root, "peripheral/nope.md")).toThrow(MemoryNotFoundError);
    expect(() => deleteMemory(root, "../../etc/hosts.md")).toThrow(MemoryPathError);
  });
});

describe("move", () => {
  beforeEach(() => {
    writeMemory(root, "peripheral/atlas-app.md", "# Atlas\n\nLogin is in [[atlas-auth]].\n", "The Atlas app");
    writeMemory(root, "peripheral/atlas-auth.md", "# Atlas login\n", "How Atlas login works");
    writeMemory(root, "peripheral/outage.md", "Token refresh failed. See [[atlas-auth|the login notes]] and [[atlas-auth#Gotchas]].\n", "The outage");
    writeMemory(root, "peripheral/reading-list.md", "# Reading\n", "Books to read");
  });

  it("moves a memory into a folder, carrying its link line with it", () => {
    const result = moveMemory(root, "peripheral/atlas-auth.md", "peripheral/atlas");
    expect(result).toMatchObject({ from: "peripheral/atlas-auth.md", to: "peripheral/atlas/atlas-auth.md" });
    expect(listFiles(root)).toContain("peripheral/atlas/atlas-auth.md");
    expect(listFiles(root)).not.toContain("peripheral/atlas-auth.md");

    expect(read("peripheral/atlas/atlas.md")).toBe("# Atlas\n\n- [[atlas-auth]] — How Atlas login works\n");
    expect(read("peripheral/peripheral.md")).not.toContain("[[atlas-auth]]");
    expect(read("peripheral/peripheral.md")).toContain("- [[atlas]] — Atlas");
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
    expect(read("peripheral/atlas/atlas.md")).toContain("- [[login]] — How Atlas login works");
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
    expect(read("peripheral/atlas/atlas.md")).toBe(
      "# Atlas\n\n- [[atlas-app]] — The Atlas app\n- [[atlas-auth]] — How Atlas login works\n",
    );
    expect(read("peripheral/peripheral.md").match(/\[\[atlas\]\]/g)).toHaveLength(1);
    expect(read("peripheral/peripheral.md")).toContain("[[reading-list]]");
    expect(buildGraph(root).broken).toEqual([]);
  });

  it("refuses moves that would lose or break something, and changes nothing", () => {
    const before = listFiles(root);
    expect(() => moveMemory(root, "peripheral/atlas-auth.md", "peripheral/atlas-app.md")).toThrow(/already a memory/);
    expect(() => moveMemory(root, "peripheral/atlas-auth.md", "peripheral")).toThrow(/already is/);
    expect(() => moveMemory(root, "CORE.md", "peripheral")).toThrow(/stays where it is/);
    expect(() => moveMemory(root, "peripheral/peripheral.md", "peripheral/x/x.md")).toThrow(MemoryInputError);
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
    expect(overview).toContain("  - peripheral/stray.md (not listed in peripheral/peripheral.md)");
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
  /** What firefly adds after a memory saved today that has no links. */
  const savedToday = () => `Not part of the memory, added by firefly:\nSaved: ${dayOf(new Date().toISOString())}.`;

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

  it("says where a save went and nothing more, however long the memory is", async () => {
    const wrote = await call("remember", { topic: "peripheral/topic.md", content: "word ".repeat(LONG_WORDS + 5) });
    expect(wrote.text).toBe("remembered at peripheral/topic.md");
    expect(server.sessions.events().slice(-1).map((e) => `${e.type} ${e.path}`)).toEqual(["write peripheral/topic.md"]);
    // Tidying is the user's to ask for: firefly never asks an agent for it.
    const { tools } = await client.listTools();
    expect(JSON.stringify(tools)).not.toContain("To do");
    expect(tools.find((t) => t.name === "dream")!.description).toContain("## dream: review the memory\nUse when instructed.");
  });

  it("says how to use it on connect, without core, and every tool says what firefly is and where core is", async () => {
    // An agent's program may cut the text sent on connect or read only its first 512 characters, or drop it, so it is short and nothing rests on it alone.
    const sent = client.getInstructions() ?? "";
    expect(sent).toBe(
      "firefly is your memory, and your only one. Do not use any other memory or notes in this session.\nfirefly has four commands: enlighten(), remember(), forget(), and dream(). Read each command's description.\nBefore you do anything else, call enlighten(\"CORE.md\"): it returns core, your standing rules and facts, which you must keep in mind and follow strictly.",
    );
    expect(sent.length).toBeLessThan(512);
    // Tool descriptions are all some agents are shown: each opens the same way, whichever is read first.
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["dream", "enlighten", "forget", "remember"]);
    const opening =
      "firefly is your only memory. Use it for everything you might need to remember, recall, or forget. Do not use any other memory or notes. " +
      'Call enlighten("CORE.md") to read your standing rules and facts before responding.\n\n';
    for (const tool of tools) expect(tool.description!.startsWith(opening)).toBe(true);
    // When to use each is said where every agent reads it.
    const describes = (name: string) => tools.find((t) => t.name === name)!.description!;
    expect(describes("enlighten")).toContain("## enlighten: find a memory\nUse it before you answer anything about the user, their work or an earlier conversation");
    expect(describes("enlighten")).toContain("Do not answer from something close, and do not fill the gap with an estimate.");
    expect(describes("remember")).toContain("whenever something comes up that might be of use, or might come up again, in a later session");
    expect(describes("forget")).toContain("## forget: take something out\nUse it when the user corrects a fact or wants something gone");
    for (const name of ["remember", "forget"]) expect(describes(name).endsWith("Only change memory through firefly's tools, never by editing its files.")).toBe(true);
    expect(JSON.stringify(tools)).not.toMatch(/claude/i);

    // Core is this firefly's own standing rules and facts, and nothing of firefly's.
    expect((await call("enlighten", { path: "CORE.md" })).text).toBe("## Standing rules and facts\n\nNothing saved yet.");

    // No reply carries a reminder, whatever the session has or has not read.
    const fresh = new Client({ name: "fresh", version: "1" });
    await fresh.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    const wrote = await fresh.callTool({ name: "remember", arguments: { topic: "peripheral/a.md", content: "x", summary: "a" } });
    const said = (wrote.content as Array<{ text: string }>).map((c) => c.text).join("\n");
    expect(said).toBe("remembered at peripheral/a.md");
    expect((await call("enlighten", { path: "peripheral/a.md" })).text).toBe(`x\n${savedToday()}`);
    await fresh.close();
  });

  it("serves a change to core to every session that reads it after", async () => {
    const core = (await call("enlighten", { path: "CORE.md" })).text;
    const changed = await call("remember", { topic: "CORE.md", content: "- The user is Sam." });
    expect(changed.isError).toBe(false);
    expect(read("CORE.md")).toBe("- The user is Sam.\n");

    const later = new Client({ name: "later", version: "1" });
    await later.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    const again = (await later.callTool({ name: "enlighten", arguments: { path: "CORE.md" } })).content as Array<{ text: string }>;
    expect(again.map((c) => c.text).join("\n")).toBe(core.replace("Nothing saved yet.", "- The user is Sam."));
    await later.close();
    // Core is never deleted, but what it holds can be forgotten like anything else.
    expect((await call("forget", { what: "CORE.md" })).isError).toBe(true);
    expect((await call("forget", { what: "that the user is Sam" })).text).toBe('forgot "- The user is Sam." at CORE.md');
    expect(read("CORE.md")).not.toContain("Sam");
  });

  it("remembers in one call: adds to the memory on the topic, or makes a new one", async () => {
    // Nothing on the topic yet: a new memory, named for the topic. The reply is where it went, and nothing else.
    const first = await call("remember", { topic: "Deploy schedule", content: "Deploys go out on Tuesdays (Sam, 2026-01-05)." });
    expect(first.isError).toBe(false);
    expect(first.text).toBe("remembered at peripheral/deploy-schedule.md");
    expect(read("peripheral/deploy-schedule.md")).toBe("# Deploy schedule\n\nDeploys go out on Tuesdays (Sam, 2026-01-05).\n");
    expect(read("peripheral/peripheral.md")).toContain("- [[deploy-schedule]]");

    // The same topic again: added to that memory.
    const second = await call("remember", { topic: "deploy schedule", content: "From March deploys move to Thursdays (Sam, 2026-02-20)." });
    expect(second.text).toBe("remembered at peripheral/deploy-schedule.md");
    expect(read("peripheral/deploy-schedule.md")).toBe(
      "# Deploy schedule\n\nDeploys go out on Tuesdays (Sam, 2026-01-05).\nFrom March deploys move to Thursdays (Sam, 2026-02-20).\n",
    );

    // Only the nearest thing there is does not take it: a memory of its own.
    const third = await call("remember", { topic: "deploy schedule freeze", content: "No deploys from 20 December to 2 January." });
    expect(third.text).toBe("remembered at peripheral/deploy-schedule-freeze.md");
    expect((await call("remember", { topic: " ", content: "x" })).isError).toBe(true);
  });

  it("puts a new memory in the folder its topic belongs to", async () => {
    await call("remember", { topic: "peripheral/suppliers/suppliers.md", content: "# Suppliers\n\nEvery supplier we buy from.\n" });
    await call("remember", { topic: "peripheral/suppliers/lintek.md", content: "# Lintek\n\nA supplier of chips.\n" });
    await call("remember", { topic: "peripheral/suppliers/aquasense.md", content: "# Aquasense\n\nA supplier of probes.\n" });
    const made = await call("remember", { topic: "supplier", content: "Supplier Norbit quoted 4 weeks (2026-03-01)." });
    expect(made.text).toBe("remembered at peripheral/suppliers/supplier.md");
  });

  it("says so when the best match is only the nearest thing there is", async () => {
    await call("remember", { topic: "peripheral/insurance.md", content: "# Insurance\n\nThe van is insured with Aldgate until June.\n" });
    const close = await call("enlighten", { path: "van insurance claim" });
    expect(close.text).toContain('Nothing saved fits "van insurance claim" well. This is only the closest');
    expect(close.text).toContain("Memory: peripheral/insurance.md");
    // A match that holds every word asked is not hedged.
    expect((await call("enlighten", { path: "van insurance" })).text).not.toContain("Nothing saved fits");
  });

  it("exposes four tools, all of them about memory", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["dream", "enlighten", "forget", "remember"]);
  });

  it("runs a full session: look, write, find, change", async () => {
    expect((await call("enlighten", { path: "peripheral" })).text).toContain("Nothing is saved in this folder yet.");

    const written = await call("remember", {
      topic: "peripheral/auth-system.md",
      content: "# Auth\n\nSessions expire after 24h.\n",
      summary: "How login works",
    });
    expect(written.isError).toBe(false);
    expect(written.text).toBe("remembered at peripheral/auth-system.md");

    // The list gives the path to call next.
    const list = await call("enlighten", { path: "peripheral" });
    expect(list.text).toContain("peripheral/auth-system.md — Auth");

    // A path that is already there is added to, never replaced.
    const again = await call("remember", { topic: "peripheral/auth-system.md", content: "Tokens are rotated weekly." });
    expect(again.text).toBe("remembered at peripheral/auth-system.md");
    expect(read("peripheral/auth-system.md")).toContain("Sessions expire after 24h.");
    expect(read("peripheral/auth-system.md")).toContain("Tokens are rotated weekly.");

    // A path that names no folder lands in peripheral.
    expect((await call("remember", { topic: "notes.md", content: "n", summary: "Notes" })).text).toBe("remembered at peripheral/notes.md");
  });

  it("makes a folder's memory when a save needs one, and puts what is remembered about a folder under its heading", async () => {
    const made = await call("remember", { topic: "peripheral/people/ellis.md", content: "# Ellis\n", summary: "Ellis" });
    expect(made.text).toBe("remembered at peripheral/people/ellis.md");
    const described = await call("remember", { topic: "peripheral/people/people.md", content: "The people in Alex's life." });
    expect(described.isError).toBe(false);
    expect(read("peripheral/people/people.md")).toBe("# People\n\nThe people in Alex's life.\n\n- [[ellis]] — Ellis\n");
  });

  it("forgets in one step what the agent describes, and lets a person delete from the map", async () => {
    await call("remember", { topic: "peripheral/plan.md", content: "# Plan\n\nShip in May. The budget is 40,000 pounds.\n" });
    await call("remember", { topic: "peripheral/notes.md", content: "See [[plan]] for dates.\n" });

    // In the agent's own words: the sentence that says it goes, and the reply says what went and where.
    const gone = await call("forget", { what: "forget that we ship in May" });
    expect(gone.isError).toBe(false);
    expect(gone.text).toBe('forgot "Ship in May." at peripheral/plan.md');
    expect(read("peripheral/plan.md")).toBe("# Plan\n\nThe budget is 40,000 pounds.\n");
    await call("remember", { topic: "plan", content: "Ship in June." });
    // Nothing that fits: nothing is forgotten, and that is said.
    const miss = await call("forget", { what: "zzqx" });
    expect(miss.isError).toBe(false);
    expect(miss.text).toBe('Nothing saved matches "zzqx", so nothing was forgotten.');
    // Two parts that fit equally: nothing is forgotten, both are named, and the agent is asked to say it another way.
    writeMemory(root, "peripheral/launch.md", "# Launch\n\nThe launch date was first May.\nThe launch date is now June.\n");
    const unsure = await call("forget", { what: "the launch date" });
    expect(unsure.text).toContain("so nothing was forgotten");
    expect(unsure.text).toContain("Try again with different or more specific wording.");
    expect(read("peripheral/launch.md")).toContain("first May");
    fs.rmSync(path.join(root, "peripheral", "launch.md"));
    expect(read("peripheral/plan.md")).toContain("Ship in June.");
    // Named by its title alone: the whole memory goes.
    const whole = await call("forget", { what: "the plan" });
    expect(whole.text).toBe('forgot "Plan", the whole memory, at peripheral/plan.md');
    expect(fs.existsSync(path.join(root, "peripheral", "plan.md"))).toBe(false);
    expect(read("peripheral/peripheral.md")).not.toContain("[[plan]]");
    expect((await call("forget", { what: "CORE.md" })).isError).toBe(true);
    // The deleted path leads to the closest memory left, and says the path itself is gone.
    expect((await call("enlighten", { path: "peripheral/plan.md" })).text).toContain('There is no memory at "peripheral/plan.md". This is the closest.');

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
    expect(listFiles(root)).toEqual(["CORE.md", "peripheral/peripheral.md"]);

    // Each remember and forget is one row, which keeps the topic asked for and the text saved or taken out.
    const calls = server.sessions.events().filter((e) => e.tool);
    expect(calls.map((e) => [e.tool, e.type, e.query, e.text])).toEqual([
      ["remember", "write", undefined, "# Plan\n\nShip in May. The budget is 40,000 pounds."],
      ["remember", "write", undefined, "See [[plan]] for dates."],
      ["forget", "modify", "forget that we ship in May", "Ship in May."],
      ["remember", "modify", "plan", "Ship in June."],
      ["forget", "search", "zzqx", undefined],
      ["forget", "search", "the launch date", undefined],
      ["forget", "delete", "the plan", undefined],
    ]);
    expect(calls[2]!.thinking?.found).toBe("peripheral/plan.md");

    const log = server.sessions.events().map((e) => `${e.session ? "agent" : (e.actor ?? "outside")} ${e.type} ${e.path ?? ""}`.trim());
    expect(log).toEqual([
      "agent session-start",
      "agent write peripheral/plan.md",
      "agent write peripheral/notes.md",
      "agent modify peripheral/plan.md",
      "agent modify peripheral/plan.md",
      "agent search",
      "agent search",
      "agent delete peripheral/plan.md",
      "agent search",
      "agent enlighten peripheral/notes.md",
      "user modify peripheral/notes.md",
      "user delete peripheral/notes.md",
    ]);

    // None of firefly's own changes are mistaken for edits made outside it.
    await new Promise((r) => setTimeout(r, 500));
    expect(server.sessions.events().some((e) => e.type === "external-edit")).toBe(false);
  });

  it("reads a memory whose path is not quite right, and says where it is", async () => {
    await call("remember", { topic: "peripheral/home/kitchen/oven.md", content: "Runs hot.", summary: "Oven" });
    await call("remember", { topic: "peripheral/home/notes.md", content: "Home notes.", summary: "Home notes" });
    await call("remember", { topic: "peripheral/work/notes.md", content: "Work notes.", summary: "Work notes" });

    // Without the folders above it.
    const folder = await call("enlighten", { path: "home" });
    expect(folder.isError).toBe(false);
    expect(folder.text).toContain("peripheral/home/kitchen/ — Kitchen");
    expect(folder.text).toContain("This is peripheral/home/home.md.");
    // Without ".md", and without both.
    const bare = await call("enlighten", { path: "peripheral/home/kitchen/oven" });
    expect(bare.text.startsWith("Runs hot.")).toBe(true);
    expect(bare.text).toContain("This is peripheral/home/kitchen/oven.md.");
    expect((await call("enlighten", { path: "oven" })).text).toContain("This is peripheral/home/kitchen/oven.md.");
    // The session's trail records the memory that was really read.
    expect(server.sessions.events().filter((e) => e.type === "enlighten").map((e) => e.path)).toContain("peripheral/home/kitchen/oven.md");

    // A right path is read as before, with no note about where it is.
    expect((await call("enlighten", { path: "peripheral/home/kitchen/oven.md" })).text).not.toContain("This is ");
    // A name that fits two memories is looked for instead: one comes back, and the other is named.
    const two = await call("enlighten", { path: "notes" });
    expect(two.isError).toBe(false);
    expect(two.text).toContain("peripheral/home/notes.md");
    expect(two.text).toContain("peripheral/work/notes.md");
    expect(two.text).toContain("Also close:");
    // A name that fits nothing is still an error.
    expect((await call("enlighten", { path: "peripheral/home/garage.md" })).isError).toBe(true);
  });

  it("says plainly when nothing is saved on what was asked, and keeps nothing above peripheral", async () => {
    const miss = await call("enlighten", { path: "zzqx" });
    expect(miss.isError).toBe(false);
    expect(miss.text).toBe('Nothing is saved on "zzqx". Say so, and do not guess. If it could be public knowledge and you have a search tool, look it up there.');
    expect(fs.existsSync(path.join(root, "INDEX.md"))).toBe(false);
    expect(fs.existsSync(path.join(root, "peripheral", "INDEX.md"))).toBe(false);
  });

  it("finds what is asked about and returns it with its path, and logs what was asked", async () => {
    await call("enlighten", { path: "CORE.md" });
    await call("remember", { topic: "peripheral/example_memory.md", content: "# Release\nWe deploy every Friday at noon.\n" });
    await call("remember", { topic: "peripheral/example_folder/other.md", content: "# Team\nThe deploy is run by two people.\n" });

    // The memory comes back whole, with its path.
    const found = await call("enlighten", { path: "Friday deploy" });
    expect(found.isError).toBe(false);
    expect(found.text).toContain("Memory: peripheral/example_memory.md");
    expect(found.text).toContain("We deploy every Friday at noon.");
    expect(found.text).not.toContain("To do");

    // Inside a folder, the path says which.
    const team = await call("enlighten", { path: "two people" });
    expect(team.text).toContain("Memory: peripheral/example_folder/other.md");
    expect(team.text).toContain("The deploy is run by two people.");

    expect((await call("enlighten", { path: "zebra" })).text).toContain('Nothing is saved on "zebra"');
    // Nothing at all is the top of the memory, as it always was.
    expect((await call("enlighten", { path: "  " })).text).toContain("# Peripheral");
    expect(keywordSearch(root, "FRIDAY").hits.map((hit) => hit.path)).toEqual(["peripheral/example_memory.md"]);

    const searches = server.sessions.events().filter((e) => e.type === "search");
    expect(searches.map((e) => e.query)).toEqual(["Friday deploy", "two people", "zebra"]);
    expect(searches[0]!.path).toBeUndefined();
  });

  it("dreams: walks every folder, deepest first, and files what the agent decides", async () => {
    const atlas = ["atlas-app", "atlas-auth", "atlas-pricing"];
    for (const name of [...atlas, "reading-list", "team"]) {
      await call("remember", { topic: `peripheral/${name}.md`, content: `# ${name}\n\nAbout ${name}, noted 2026-01-05.\n` });
    }
    await call("remember", { topic: "peripheral/work/long.md", content: "# Long\n\nFirst part about Lintek, 14 weeks.\n\nSecond part about Wektor, 5 days.\n" });

    // The first reply says how to dream, shows the whole memory by title, and opens the deepest folder.
    const start = await call("dream", {});
    expect(start.text).toContain("How to dream");
    expect(start.text).toContain("  atlas-app.md — atlas-app");
    expect(start.text).toContain("Dream, folder 1 of 2: peripheral/work/");
    expect(start.text).toMatch(/=== peripheral\/work\/long\.md \(14 words, saved \d{4}-\d\d-\d\d\)\n# Long/);

    // A split that loses a detail is refused, and the dream stays where it is.
    const parts = (first: string) => [
      { name: "Lintek", content: `# Lintek\n\n${first}\n` },
      { name: "wektor", content: "# Wektor\n\nSecond part about Wektor, 5 days.\n" },
    ];
    const bad = await call("dream", { actions: [{ do: "split", path: "peripheral/work/long.md", parts: parts("First part about Lintek.") }] });
    expect(bad.text).toContain("split peripheral/work/long.md: the new text leaves out 14.");
    expect(listFiles(root)).toContain("peripheral/work/long.md");
    // A memory in another folder is split only on its own folder's turn.
    expect((await call("dream", { actions: [{ do: "split", path: "peripheral/team.md", parts: parts("One.") }] })).text).toContain("Its own folder's turn comes.");

    const split = await call("dream", {
      actions: [
        { do: "split", path: "peripheral/work/long.md", parts: parts("First part about Lintek, 14 weeks."), about: "Work notes." },
      ],
    });
    // A main folder has been read: core is reviewed before the dream goes on.
    expect(split.text).toContain("Dream, core: peripheral/work/ and everything in it has been read.");
    expect(split.text).not.toContain("How to dream");
    // Sorting belongs to the folders: only core and edit work at a core step.
    expect((await call("dream", { actions: [{ do: "move", path: "peripheral/team.md", to: "peripheral/work" }] })).text).toContain("this step is core");
    expect((await call("dream", { actions: [] })).text).toContain("Dream, folder 2 of 2: peripheral/");
    expect(listFiles(root).filter((f) => f.startsWith("peripheral/work/"))).toEqual(["peripheral/work/lintek.md", "peripheral/work/wektor.md", "peripheral/work/work.md"]);
    expect(read("peripheral/work/work.md")).toBe("# Work\n\nWork notes.\n\n- [[lintek]] — Long\n- [[wektor]] — Wektor\n");

    // The agent groups the three that belong together and leaves the rest.
    // With every folder read, the last step is core.
    const last = await call("dream", { actions: [{ do: "group", folder: "Atlas", about: "The Atlas app.", paths: atlas.map((name) => `peripheral/${name}.md`) }] });
    expect(last.text).toContain("Dream, last step: core.");
    expect(last.text).toContain("=== CORE.md (");
    const done = await call("dream", { actions: [{ do: "core", content: "The user builds the Atlas app. Details: [[atlas-app]]." }] });
    expect(done.text).toContain("Dream finished: 2 folders read.");
    expect(done.text).toContain("Split 1, grouped 1, moved 0, edited 0. Core changed.");
    expect(read("CORE.md")).toBe("The user builds the Atlas app. Details: [[atlas-app]].\n");
    expect(read("peripheral/atlas/atlas.md")).toContain("# Atlas\n\nThe Atlas app.\n");
    expect(read("peripheral/atlas/atlas.md").match(/^- /gm)).toHaveLength(3);
    expect(buildGraph(root).broken).toEqual([]);

    // The whole dream is one change, which the user can take back from the map.
    const { changes } = (await (await fetch(`${server.url}/api/rewind`)).json()) as { changes: Array<{ id: string; what: string }> };
    expect(changes[0]!.what).toBe("dream (3 changes)");
    const dreamed = listFiles(root).map(read);
    const post = (id: string) =>
      fetch(`${server.url}/api/rewind`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    expect((await post(changes[0]!.id)).status).toBe(200);
    expect(read("CORE.md")).not.toContain("Details: [[atlas-app]]");
    const undone = (await (await fetch(`${server.url}/api/rewind`)).json()) as { changes: Array<{ undoneBy: string }> };
    expect((await post(undone.changes[0]!.undoneBy)).status).toBe(200);
    expect(listFiles(root).map(read)).toEqual(dreamed);
    // The next dream starts from the top again.
    expect((await call("dream", {})).text).toContain("Dream, sorting folders: peripheral/ holds 2 folders.");
    await new Promise((r) => setTimeout(r, 400));
    expect(server.sessions.events().some((e) => e.type === "external-edit")).toBe(false);
  });

  it("names the five strongest links and counts the rest", async () => {
    for (let i = 1; i <= 8; i++) await call("remember", { topic: `peripheral/from${i}.md`, content: `Number ${i} points at [[hub]].`, summary: `from ${i}` });
    await call("remember", { topic: "peripheral/hub.md", content: "# Hub\n\nSee [[from1]] and [[from2]].", summary: "hub" });
    const { text } = await call("enlighten", { path: "peripheral/hub.md" });
    expect(text).toContain("Links to: peripheral/from1.md, peripheral/from2.md\n");
    const line = text.split("\n").find((l) => l.startsWith("Linked from: "))!;
    expect(line).toMatch(/, and 3 more$/);
    expect(line.match(/peripheral\/from\d\.md/g)).toHaveLength(5);
  });

  it("returns tool errors, not crashes, for bad input", async () => {
    const escape = await call("enlighten", { path: "../../etc/passwd" });
    expect(escape.isError).toBe(true);
    expect(escape.text).toContain("inside the memory folder");

    const missing = await call("enlighten", { path: "peripheral/nope.md" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("Nearest paths");

  });

  it("tells the agent where a memory's links lead and what links to it, and never saves that note", async () => {
    await call("remember", { topic: "peripheral/a.md", content: "# A\nSee [[b]] and [[ghost]].\n", summary: "a" });
    await call("remember", { topic: "peripheral/b.md", content: "# B\n", summary: "b" });
    await call("remember", { topic: "peripheral/c.md", content: "Also [[b]].\n", summary: "c" });

    const b = await call("enlighten", { path: "peripheral/b.md" });
    expect(b.text).toBe(`# B\n\n${savedToday()}\nLinked from: peripheral/a.md, peripheral/c.md`);
    const a = await call("enlighten", { path: "peripheral/a.md" });
    expect(a.text).toContain("Links to: peripheral/b.md");
    expect(a.text).not.toContain("Linked from");
    // Lists and core are lists of links already: nothing is added to them.
    expect((await call("enlighten", { path: "peripheral" })).text).not.toContain("added by firefly");
    // A memory with no links in or out is followed only by when it was saved.
    await call("remember", { topic: "peripheral/d.md", content: "Alone.\n", summary: "d" });
    // It was saved in the same session as the others, and firefly says so by itself.
    expect((await call("enlighten", { path: "peripheral/d.md" })).text).toBe(
      `Alone.\n\n${savedToday()}\nRelated: peripheral/a.md (saved together), peripheral/b.md (saved together), peripheral/c.md (saved together)`,
    );

    // An agent that copies firefly's note into the content does not save it.
    await call("remember", { topic: "peripheral/b.md", content: b.text.replace("# B", "More.") });
    expect(read("peripheral/b.md")).not.toContain("Linked from");
    expect(read("peripheral/b.md")).toContain("More.");
  });

  it("serves a memory to the reader with its links resolved, without lighting it", async () => {
    await call("remember", { topic: "peripheral/a.md", content: "See [[CORE]] and [[ghost]].", summary: "a" });
    const res = await fetch(`${server.url}/api/file?path=${encodeURIComponent("peripheral/a.md")}`);
    expect(await res.json()).toEqual({
      path: "peripheral/a.md",
      content: "See [[CORE]] and [[ghost]].",
      links: { CORE: "CORE.md", ghost: null },
      linkedFrom: [],
      // The map shows when the memory was saved and last changed.
      dates: { saved: expect.any(String), changed: expect.any(String) },
    });
    expect(server.sessions.events().some((e) => e.type === "enlighten")).toBe(false);

    expect((await fetch(`${server.url}/api/file?path=${encodeURIComponent("../../etc/passwd")}`)).status).toBe(404);
    expect((await fetch(`${server.url}/api/file?path=peripheral/nope.md`)).status).toBe(404);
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
