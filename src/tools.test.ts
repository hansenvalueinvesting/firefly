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
  const emma = "# Emma\n\nGirlfriend since 2024.\n\n- Birthday: 14 June.\n- Loves hiking.\n";
  beforeEach(() => {
    writeMemory(root, "peripheral/people/emma.md", emma, "Emma");
  });

  it("replaces part of a line and leaves the rest as it was", () => {
    const result = editMemory(root, "peripheral/people/emma.md", "14 June", "15 June");
    expect(read("peripheral/people/emma.md")).toBe(emma.replace("14 June", "15 June"));
    expect(result.was).toBe(emma);
    expect(result.loose).toBe(false);
  });

  it("replaces several lines at once", () => {
    editMemory(root, "peripheral/people/emma.md", "- Birthday: 14 June.\n- Loves hiking.", "- Birthday: 14 June, born 1999.");
    expect(read("peripheral/people/emma.md")).toBe("# Emma\n\nGirlfriend since 2024.\n\n- Birthday: 14 June, born 1999.\n");
  });

  it("deletes a line without leaving an empty one", () => {
    editMemory(root, "peripheral/people/emma.md", "- Birthday: 14 June.", "");
    expect(read("peripheral/people/emma.md")).toBe("# Emma\n\nGirlfriend since 2024.\n\n- Loves hiking.\n");
    editMemory(root, "peripheral/people/emma.md", "- Loves hiking.\n", "");
    expect(read("peripheral/people/emma.md")).toBe("# Emma\n\nGirlfriend since 2024.\n");
  });

  it("adds at the end when old_text is empty, or after the line given", () => {
    editMemory(root, "peripheral/people/emma.md", "", "- Favourite food: Thai.");
    expect(read("peripheral/people/emma.md")).toBe(`${emma}- Favourite food: Thai.\n`);
    editMemory(root, "peripheral/people/emma.md", "- Birthday: 14 June.", "- Birthday: 14 June.\n- Lives in Leeds.");
    expect(read("peripheral/people/emma.md")).toContain("- Birthday: 14 June.\n- Lives in Leeds.\n- Loves hiking.");
  });

  it("refuses old_text that is in the memory more than once, and changes nothing", () => {
    expect(() => editMemory(root, "peripheral/people/emma.md", "- ", "* ")).toThrow(/2 times/);
    expect(read("peripheral/people/emma.md")).toBe(emma);
  });

  it("refuses old_text that is not there, and shows the closest line", () => {
    expect(() => editMemory(root, "peripheral/people/emma.md", "- Birthday: 4 July.", "x")).toThrow(
      /old_text is not in "peripheral\/people\/emma\.md", so nothing changed\. The closest line is:\n- Birthday: 14 June\./,
    );
    expect(() => editMemory(root, "peripheral/people/emma.md", "Loves hiking.", "Loves hiking.")).toThrow(/nothing changed/);
    expect(() => editMemory(root, "peripheral/people/emma.md", "", "")).toThrow(MemoryInputError);
    expect(() => editMemory(root, "peripheral/people/nope.md", "a", "b")).toThrow(MemoryNotFoundError);
    expect(read("peripheral/people/emma.md")).toBe(emma);
  });

  it("finds whole lines copied with different spacing", () => {
    const result = editMemory(root, "peripheral/people/emma.md", "-  Loves hiking.  \n", "- Loves climbing.");
    expect(result.loose).toBe(true);
    expect(read("peripheral/people/emma.md")).toBe(emma.replace("hiking", "climbing"));
  });

  it("finds a folder memory's link line as enlighten shows it", () => {
    writeMemory(root, "peripheral/people/sam.md", "# Sam\n", "Sam");
    const shown = renderIndex(root, read("peripheral/people/people.md"), "peripheral/people/people.md");
    expect(shown).toContain("peripheral/people/sam.md — Sam");
    editMemory(root, "peripheral/people/people.md", "peripheral/people/sam.md — Sam", "- [[sam]] — Sam, Hansen's brother");
    expect(read("peripheral/people/people.md")).toContain("- [[sam]] — Sam, Hansen's brother\n");
    expect(read("peripheral/people/people.md")).toContain("- [[emma]] — Emma");
  });

  it("changes only core's own part", () => {
    editMemory(root, "CORE.md", "", "- The user is Sam.");
    expect(read("CORE.md")).toBe("- The user is Sam.\n");
    editMemory(root, "CORE.md", "Sam", "Alex");
    expect(read("CORE.md")).toBe("- The user is Alex.\n");
    expect(() => editMemory(root, "CORE.md", "## Saving a memory", "x")).toThrow(/Only the part under "Standing rules and facts" can be changed/);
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

  it("removes the file, its folder's link line and bare link lines, and reports remaining mentions", () => {
    const result = deleteMemory(root, "peripheral/old-plan.md", trash());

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
      if (file.startsWith("peripheral/") && !/(^|\/)([^/]+)\/\2\.md$/.test(file)) {
        deleteMemory(root, file, trash());
      }
    }
    deleteMemory(root, "peripheral/events", trash());
    expect(() => deleteMemory(root, "peripheral", trash())).toThrow(/cannot be deleted/);
    expect(() => deleteMemory(root, "peripheral/peripheral.md", trash())).toThrow(/cannot be deleted/);
    expect(listFiles(root)).toEqual(["CORE.md", "peripheral/peripheral.md"]);
    expect(() => deleteMemory(root, "CORE.md", trash())).toThrow(/cannot be deleted/);
    expect(() => deleteMemory(root, "", trash())).toThrow(/cannot be deleted/);
    expect(listFiles(root)).toContain("CORE.md");
  });

  it("deletes a folder only once it is empty", () => {
    expect(() => deleteMemory(root, "peripheral/events", trash())).toThrow(/still holds 1 item/);
    deleteMemory(root, "peripheral/events/launch.md", trash());
    const result = deleteMemory(root, "peripheral/events", trash());
    expect(result.path).toBe("peripheral/events/events.md");
    expect(fs.existsSync(path.join(root, "peripheral", "events"))).toBe(false);
    expect(read("peripheral/peripheral.md")).not.toContain("[[events]]");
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

  it("asks for tidying only on a change, never on a read, with the user's standing permission", async () => {
    // The write that makes a memory long is asked to split it, in that turn.
    const wrote = await call("remember", { topic: "peripheral/topic.md", content: "word ".repeat(LONG_WORDS + 5), summary: "A long one." });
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
    const wrote = await fresh.callTool({ name: "remember", arguments: { topic: "peripheral/a.md", content: "x", summary: "a" } });
    const said = (wrote.content as Array<{ text: string }>).map((c) => c.text).join("\n");
    expect(said).toBe("Created peripheral/a.md (1 word).\nAdded to peripheral/peripheral.md: - [[a]] — x");
    expect((await call("enlighten", { path: "peripheral/a.md" })).text).toBe(`x\n${savedToday()}`);
    await fresh.close();
  });

  it("serves a change to core to every session that connects after it", async () => {
    const core = client.getInstructions() ?? "";
    const changed = await call("remember", { topic: "CORE.md", content: "- The user is Sam." });
    expect(changed.isError).toBe(false);
    expect(read("CORE.md")).toBe("- The user is Sam.\n");

    const later = new Client({ name: "later", version: "1" });
    await later.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    expect(later.getInstructions()).toBe(core.replace("Nothing saved yet.", "- The user is Sam."));
    await later.close();
    // Core can lose text, but never be deleted.
    expect((await call("forget", { topic: "CORE.md" })).isError).toBe(true);
    expect((await call("forget", { topic: "CORE.md", text: "- The user is Sam." })).text).toContain("Took that out of CORE.md");
    expect(read("CORE.md")).not.toContain("Sam");
  });

  it("remembers in one call: adds to the memory on the topic, or makes a new one", async () => {
    // Nothing on the topic yet: a new memory, named for the topic.
    const first = await call("remember", { topic: "Deploy schedule", content: "Deploys go out on Tuesdays (Sam, 2026-01-05)." });
    expect(first.isError).toBe(false);
    expect(first.text).toContain('Created peripheral/deploy-schedule.md (10 words): no memory was about "Deploy schedule".');
    expect(first.text).toContain("Added to peripheral/peripheral.md: - [[deploy-schedule]]");
    expect(read("peripheral/deploy-schedule.md")).toBe("# Deploy schedule\n\nDeploys go out on Tuesdays (Sam, 2026-01-05).\n");

    // The same topic again: added to that memory, and the reply shows what it already said.
    const second = await call("remember", { topic: "deploy schedule", content: "From March deploys move to Thursdays (Sam, 2026-02-20)." });
    expect(second.text).toContain("Added to peripheral/deploy-schedule.md (18 words, was 10 words).");
    expect(second.text).toContain("Before this it said:\n# Deploy schedule\n\nDeploys go out on Tuesdays (Sam, 2026-01-05).");
    expect(second.text).toContain('take it out with forget("peripheral/deploy-schedule.md", text)');
    expect(read("peripheral/deploy-schedule.md")).toBe(
      "# Deploy schedule\n\nDeploys go out on Tuesdays (Sam, 2026-01-05).\nFrom March deploys move to Thursdays (Sam, 2026-02-20).\n",
    );

    // Only the nearest thing there is does not take it: a memory of its own, with the closest named.
    const third = await call("remember", { topic: "deploy schedule freeze", content: "No deploys from 20 December to 2 January." });
    expect(third.text).toContain("Created peripheral/deploy-schedule-freeze.md");
    expect(third.text).toContain("The closest was peripheral/deploy-schedule.md.");

    // One step back takes the last remember away.
    await call("rewind", { steps: 1 });
    expect(fs.existsSync(path.join(root, "peripheral", "deploy-schedule-freeze.md"))).toBe(false);
    expect((await call("remember", { topic: " ", content: "x" })).isError).toBe(true);
  });

  it("puts a new memory in the folder its topic belongs to", async () => {
    await call("remember", { topic: "peripheral/suppliers/suppliers.md", content: "# Suppliers\n\nEvery supplier we buy from.\n" });
    await call("remember", { topic: "peripheral/suppliers/lintek.md", content: "# Lintek\n\nA supplier of chips.\n" });
    await call("remember", { topic: "peripheral/suppliers/aquasense.md", content: "# Aquasense\n\nA supplier of probes.\n" });
    const made = await call("remember", { topic: "supplier", content: "Supplier Norbit quoted 4 weeks (2026-03-01)." });
    expect(made.text).toContain("Created peripheral/suppliers/supplier.md");
  });

  it("says so when the best match is only the nearest thing there is", async () => {
    await call("remember", { topic: "peripheral/insurance.md", content: "# Insurance\n\nThe van is insured with Aldgate until June.\n" });
    const close = await call("enlighten", { path: "van insurance claim" });
    expect(close.text).toContain('Nothing saved fits "van insurance claim" well. This is only the closest');
    expect(close.text).toContain("Memory: peripheral/insurance.md");
    // A match that holds every word asked is not hedged.
    expect((await call("enlighten", { path: "van insurance" })).text).not.toContain("Nothing saved fits");
  });

  it("exposes eight tools, all of them about memory", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["enlighten", "forget", "move", "remember", "review", "rewind"]);
  });

  it("runs a full session: look, write, find, change", async () => {
    expect((await call("enlighten", { path: "peripheral" })).text).toContain("Nothing is saved in this folder yet.");

    const written = await call("remember", {
      topic: "peripheral/auth-system.md",
      content: "# Auth\n\nSessions expire after 24h.\n",
      summary: "How login works",
    });
    expect(written.isError).toBe(false);
    expect(written.text).toContain("Added to peripheral/peripheral.md: - [[auth-system]] — Auth");

    // The list gives the path to call next.
    const list = await call("enlighten", { path: "peripheral" });
    expect(list.text).toContain("peripheral/auth-system.md — Auth");

    // A path that is already there is added to, never replaced, and the reply shows what it said.
    const again = await call("remember", { topic: "peripheral/auth-system.md", content: "Tokens are rotated weekly." });
    expect(again.text).toContain("Added to peripheral/auth-system.md (10 words, was 6 words).");
    expect(again.text).toContain("Before this it said:\n# Auth\n\nSessions expire after 24h.");
    expect(again.text).toContain('take it out with forget("peripheral/auth-system.md", text)');
    expect(read("peripheral/auth-system.md")).toContain("Sessions expire after 24h.");
    expect(read("peripheral/auth-system.md")).toContain("Tokens are rotated weekly.");

    // A path that names no folder lands in peripheral.
    expect((await call("remember", { topic: "notes.md", content: "n", summary: "Notes" })).text).toContain("Created peripheral/notes.md");
  });

  it("asks for a new folder to be described with the exact remember call", async () => {
    const made = await call("remember", { topic: "peripheral/people/emma.md", content: "# Emma\n", summary: "Emma" });
    expect(made.text).toContain(
      'remember("peripheral/people/people.md", a sentence saying what peripheral/people/ holds).',
    );
    const described = await call("remember", { topic: "peripheral/people/people.md", content: "The people in Hansen's life." });
    expect(described.isError).toBe(false);
    expect(read("peripheral/people/people.md")).toBe("# People\n\nThe people in Hansen's life.\n\n- [[emma]] — Emma\n");
  });

  it("lets an agent forget part of a memory or all of it, and lets a person do the same from the map", async () => {
    await call("remember", { topic: "peripheral/plan.md", content: "# Plan\n\nShip in May.\n", summary: "The plan" });
    await call("remember", { topic: "peripheral/notes.md", content: "See [[plan]] for dates.\n", summary: "Notes" });

    // A correction is the old text forgotten and the new remembered. Found by topic: the text says which memory.
    const modified = await call("forget", { topic: "plan", text: "Ship in May." });
    expect(modified.isError).toBe(false);
    // The reply confirms the change, with the size before and after, without sending the memory back.
    expect(modified.text).toBe("Took that out of peripheral/plan.md (2 words, was 5 words).");
    await call("remember", { topic: "plan", content: "Ship in June." });
    expect(read("peripheral/plan.md")).toBe("# Plan\nShip in June.\n");
    // Text that is not there, and a topic nothing is saved on, forget nothing.
    expect((await call("forget", { topic: "plan", text: "Ship in May." })).isError).toBe(true);
    expect((await call("forget", { topic: "zzqx" })).isError).toBe(true);
    // A topic alone deletes nothing: firefly shows what it found, and the whole memory goes only by its path.
    const shown = await call("forget", { topic: "plan" });
    expect(shown.text).toContain('Nothing was forgotten yet. The memory found for "plan" is peripheral/plan.md, and it says:\n# Plan\nShip in June.');
    expect(shown.text).toContain('To forget all of it, call forget("peripheral/plan.md").');
    expect(read("peripheral/plan.md")).toContain("Ship in June.");
    expect((await call("forget", { topic: "peripheral/nope.md", text: "x" })).isError).toBe(true);

    const deleted = await call("forget", { topic: "peripheral/plan.md" });
    expect(deleted.isError).toBe(false);
    expect(deleted.text).toContain("Removed from peripheral/peripheral.md: - [[plan]] — Plan");
    expect(deleted.text).toContain("Still linked from: peripheral/notes.md");
    expect((await call("forget", { topic: "CORE.md" })).isError).toBe(true);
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
      ["remember", "write", undefined, "# Plan\n\nShip in May."],
      ["remember", "write", undefined, "See [[plan]] for dates."],
      ["forget", "modify", "plan", "Ship in May."],
      ["remember", "modify", "plan", "Ship in June."],
      ["forget", "search", "plan", undefined],
      ["forget", "delete", undefined, undefined],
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

    // The memory comes back whole, with its path and the way it was found.
    const found = await call("enlighten", { path: "Friday deploy" });
    expect(found.isError).toBe(false);
    expect(found.text).toContain("Memory: peripheral/example_memory.md");
    expect(found.text).toContain("Found by: peripheral/ → peripheral/example_memory.md");
    expect(found.text).toContain("We deploy every Friday at noon.");
    expect(found.text).not.toContain("To do");

    // Inside a folder, the route goes through it.
    const team = await call("enlighten", { path: "two people" });
    expect(team.text).toContain("Found by: peripheral/ → peripheral/example_folder/ → peripheral/example_folder/other.md");
    expect(team.text).toContain("The deploy is run by two people.");

    expect((await call("enlighten", { path: "zebra" })).text).toContain('Nothing is saved on "zebra"');
    // Nothing at all is the top of the memory, as it always was.
    expect((await call("enlighten", { path: "  " })).text).toContain("# Peripheral");
    expect(keywordSearch(root, "FRIDAY").hits.map((hit) => hit.path)).toEqual(["peripheral/example_memory.md"]);

    const searches = server.sessions.events().filter((e) => e.type === "search");
    expect(searches.map((e) => e.query)).toEqual(["Friday deploy", "two people", "zebra"]);
    expect(searches[0]!.path).toBeUndefined();
  });

  it("asks for a review after enough new memories, and lets the agent sort by what belongs together", async () => {
    await call("enlighten", { path: "peripheral" });
    await call("enlighten", { path: "CORE.md" });
    const names = [
      "atlas-app", "atlas-auth", "atlas-pricing", "reading-list", "team",
      "writing-style", "deploy", "tooling", "billing", "newsletter",
    ];
    const replies = [];
    for (const name of names) {
      replies.push(await call("remember", { topic: `peripheral/${name}.md`, content: `# ${name}\n`, summary: `About ${name}` }));
    }
    // Nothing is said until there is enough to sort; then every new memory says so until it is reviewed.
    expect(replies.slice(0, 9).every((r) => !r.text.includes("review"))).toBe(true);
    expect(replies[9]!.text).toContain("a memory review is due: 10 new memories have been saved since the last one.");
    expect(replies[9]!.text).toContain("To do in this turn, after the user's request");
    const ninth = await call("remember", { topic: "peripheral/clients.md", content: "x", summary: "Clients" });
    expect(ninth.text).toContain("a memory review is due: 11 new memories");
    // Adding to a memory adds nothing to sort, so it says nothing.
    expect((await call("remember", { topic: "peripheral/clients.md", content: "y" })).text).not.toContain("review is due");

    // A new session hears nothing when it opens: firefly asks only on a change.
    const later = new Client({ name: "later", version: "1" });
    await later.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    const text = async (name: string, args: Record<string, unknown>) =>
      ((await later.callTool({ name, arguments: args })).content as Array<{ text: string }>).map((c) => c.text).join("\n");
    expect(await text("enlighten", { path: "peripheral" })).not.toContain("review is due");
    expect(await text("enlighten", { path: "CORE.md" })).not.toContain("review is due");

    // The review shows everything, says how to sort, and never names a size limit.
    const overview = await text("review", {});
    expect(overview).toContain("12 memories in 1 folder."); // eleven new ones and CORE.md
    expect(overview).toContain("- [[atlas-pricing]] — atlas-pricing");
    expect(overview).toContain("Leave unrelated memories where they are.");

    // The agent groups the three that belong together and leaves the rest.
    for (const name of ["atlas-app", "atlas-auth", "atlas-pricing"]) {
      expect(await text("move", { from: `peripheral/${name}.md`, to: "peripheral/atlas" })).toContain(`→ peripheral/atlas/${name}.md.`);
    }
    expect(read("peripheral/atlas/atlas.md").match(/^- /gm)).toHaveLength(3);
    expect(read("peripheral/peripheral.md").match(/^- /gm)).toHaveLength(9); // eight loose memories and the atlas folder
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

  it("does not send a memory back after an edit, and asks for a long one to be split", async () => {
    const body = `# Topic\n\n## First\n\n${"alpha ".repeat(LONG_WORDS + 50)}\n\n## Second\n\nbeta\n`;
    const created = await call("remember", { topic: "peripheral/topic.md", content: "# Topic\n\nShort.\n", summary: "A topic" });
    expect(created.text).toContain("Created peripheral/topic.md (3 words).");
    expect(created.text).not.toContain("Short.");
    expect(created.text).not.toContain("is long");

    // A write that takes a memory past the length is kept whole: firefly asks the agent to split it.
    const grown = await call("remember", { topic: "peripheral/topic.md", content: body });
    expect(grown.isError).toBe(false);
    expect(grown.text).not.toContain("alpha alpha");
    expect(grown.text).toMatch(/peripheral\/topic\.md is \d+ words, past the/);
    expect(grown.text).toContain('forget("peripheral/topic.md"), or forget("peripheral/topic.md", text) for each part you moved.');
    expect(grown.text).toContain('remember("peripheral/example_memory.md", content) for each part');
    expect(grown.text).toContain("Do not make a new folder.");
    // firefly never splits a memory by itself.
    expect((await call("enlighten", { path: "peripheral/topic.md" })).isError).toBe(false);
    expect(listFiles(root).filter((f) => f.startsWith("peripheral/topic"))).toEqual(["peripheral/topic.md"]);

    // An edit says the same. Reading it does not: firefly asks only when memory changes.
    const edited = await call("forget", { topic: "peripheral/topic.md", text: "beta" });
    expect(edited.text).toMatch(/Took that out of peripheral\/topic\.md \(\d+ words, was \d+ words\)\./);
    expect(edited.text).not.toContain("alpha alpha");
    expect(edited.text).toContain('forget("peripheral/topic.md")');
    expect((await call("enlighten", { path: "peripheral/topic.md" })).text).not.toContain("past the");
    // Nor does an index.
    expect((await call("enlighten", { path: "peripheral" })).text).not.toContain("past the");

    // Splitting is the agent's to do, by writing the chunks itself: there is no tool that does it.
    await call("remember", { topic: "peripheral/topic-first.md", content: "# First\n\nalpha\n", summary: "The first part of the topic" });
    await call("remember", { topic: "peripheral/topic-second.md", content: "# Second\n\ngamma\n", summary: "The second part of the topic" });
    await call("forget", { topic: "peripheral/topic.md" });
    const index = (await call("enlighten", { path: "peripheral" })).text;
    expect(index).toContain("peripheral/topic-first.md — First");
    expect(index).toContain("peripheral/topic-second.md — Second");
    expect(index).not.toContain("peripheral/topic.md");
    expect((await call("review", {})).text).not.toContain("Long memories");
  });

  it("asks for subfolders when a folder's memory grows long, and never refuses a write", async () => {
    // Each entry adds about a dozen words to the folder's memory.
    let crossed: string | undefined;
    for (let i = 1; i <= 40; i++) {
      const reply = await call("remember", { topic: `peripheral/things/memory-${i}.md`, content: `# Memory ${i}: what this one memory is about, in a line\n` });
      if (!crossed && reply.text.includes("the memory that describes peripheral/things/, is ")) crossed = reply.text;
    }
    // The write that makes the index long says so, and asks for subfolders.
    expect(crossed).toBeDefined();
    expect(crossed).toContain('move("peripheral/things/example_memory.md", "peripheral/things/example_folder")');
    expect(crossed).toContain("Leave a memory where it is if it fits no group.");
    // A long index never turns a write away.
    const extra = await call("remember", { topic: "peripheral/things/one-more.md", content: "x\n", summary: "One more memory in the full folder" });
    expect(extra.isError).toBe(false);
    expect(extra.text).toContain("Created peripheral/things/one-more.md");
    // The next write into it says so again. Reading that index does not, and a review lists it.
    expect(extra.text).toMatch(/the memory that describes peripheral\/things\/, is \d+ words, past the/);
    expect((await call("enlighten", { path: "peripheral/things" })).text).not.toContain("past the");
    const review = await call("review", {});
    expect(review.text).toContain(`Long folder memories (over ${LONG_INDEX_WORDS} words):`);
    expect(review.text).toMatch(/- peripheral\/things\/things\.md — \d+ words/);
    // It is asked for sooner than a memory would be: an index's threshold is the lower one.
    expect(LONG_INDEX_WORDS).toBeLessThan(LONG_WORDS);
    expect(crossed).toContain(`past the limit of ${LONG_INDEX_WORDS}`);

    // Moving a group into a subfolder shortens it, and the note goes away.
    for (let i = 1; i <= 38; i++) await call("move", { from: `peripheral/things/memory-${i}.md`, to: "peripheral/things/group" });
    expect((await call("enlighten", { path: "peripheral/things" })).text).not.toContain("past the");
    expect((await call("review", {})).text).not.toContain("- peripheral/things/things.md —");
  });

  it("tells the agent about links left broken, so it can rewire them", async () => {
    await call("remember", { topic: "peripheral/plan.md", content: "# Plan\n", summary: "The plan" });
    // A link to something that was never there is named on the write that makes it.
    const made = await call("remember", { topic: "peripheral/notes.md", content: "Dates are in [[plan]]. Budget is in [[budget]].\n", summary: "Notes" });
    expect(made.text).toContain("peripheral/notes.md links to [[budget]], which does not exist");
    expect(made.text).not.toContain("[[plan]]");

    // The user deletes a memory from the map: no agent was told.
    expect((await fetch(`${server.url}/api/file?path=peripheral/plan.md`, { method: "DELETE" })).status).toBe(200);

    // Reading a memory that linked to it says nothing; the next edit of it does.
    expect((await call("enlighten", { path: "peripheral/notes.md" })).text).not.toContain("To do");
    const read = await call("remember", { topic: "peripheral/notes.md", content: "Checked on Monday." });
    expect(read.text).toContain("links to [[plan]], [[budget]], which do not exist");
    expect(read.text).toContain('forget("peripheral/notes.md", text) with the link as the text, then remember("peripheral/notes.md", content)');
    // A review lists every one.
    const review = await call("review", {});
    expect(review.text).toContain("Broken links:");
    expect(review.text).toContain("- peripheral/notes.md links to [[plan]], [[budget]], which do not exist");

    // Rewiring clears it.
    const fixed = await call("forget", { topic: "peripheral/notes.md", text: "Dates are in [[plan]]. Budget is in [[budget]]." });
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
