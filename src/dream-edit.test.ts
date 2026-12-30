import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dream, type Action } from "./dream.js";
import { initMemory, listFiles, LONG_CORE_WORDS, memoryRoot, writeMemory } from "./memory.js";
import type { Rewind } from "./rewind.js";

let home: string;
let root: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-edit-"));
  root = memoryRoot(home);
  initMemory(home);
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const rewind = { record: () => {}, catchUp: () => {} } as unknown as Rewind;
const reaches = async () => true;
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
const step = (dream: Dream, actions?: Action[]) => dream.call(actions, "t", () => {}, reaches);

describe("dream: edit", () => {
  it("merges memories into one at the edited path, across folders, and points links there", async () => {
    writeMemory(root, "peripheral/scout/dreamer.md", "# Scout's dreamer\n\nBuilt on 2026-12-17 in dreaming-agent/.\n", "dreamer");
    writeMemory(root, "peripheral/agents/dreamer-schedule.md", "# Dreamer schedule\n\nDreams 20 minutes before each 5-hour reset.\n", "schedule");
    writeMemory(root, "peripheral/notes.md", "# Notes\n\nSee [[dreamer-schedule]] for when it runs.\n", "notes");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    const reply = await step(dream, [
      { do: "edit", path: "peripheral/scout/dreamer.md", merge: ["peripheral/agents/dreamer-schedule.md"], content: "# Scout's dreamer\n\nBuilt on 2026-12-17 in dreaming-agent/. Dreams 20 minutes before each 5-hour reset." },
    ]);
    expect(reply.text).not.toContain("Not done");
    expect(read("peripheral/scout/dreamer.md")).toContain("Dreams 20 minutes before each 5-hour reset.");
    expect(listFiles(root)).not.toContain("peripheral/agents/dreamer-schedule.md");
    expect(read("peripheral/notes.md")).toContain("See [[dreamer]] for when it runs.");
    expect(read("peripheral/agents/agents.md")).not.toContain("dreamer-schedule");
    // Until the dream ends, the copy from before it began holds what was merged away.
    expect(fs.existsSync(path.join(home, "dream", "before", "peripheral", "agents", "dreamer-schedule.md"))).toBe(true);
  });

  it("refuses a merge that loses a detail", async () => {
    writeMemory(root, "peripheral/a.md", "# A\n\nRuns at 03:30.\n", "a");
    writeMemory(root, "peripheral/b.md", "# B\n\nUses opus.\n", "b");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    const reply = await step(dream, [{ do: "edit", path: "peripheral/a.md", merge: ["peripheral/b.md"], content: "# A\n\nUses opus." }]);
    expect(reply.text).toContain("Not done");
    expect(listFiles(root)).toContain("peripheral/b.md");
  });

  it("corrects a memory in any folder, and drops a detail only when told it is meant to go", async () => {
    writeMemory(root, "peripheral/work/launch.md", "# Launch\n\nThe launch is on 2026-05-02.\n", "launch");
    writeMemory(root, "peripheral/launch-moved.md", "# Launch moved\n\nOn 2026-04-20 the launch moved to 2026-06-10.\n", "moved");
    const dream = new Dream(home, root, rewind, () => ({ saved: "2026-03-01T12:00:00Z", changed: "2026-04-20T12:00:00Z" }));
    // Each memory is shown with its dates, so the agent can tell which is newer.
    expect((await step(dream)).text).toContain("launch.md (7 words, saved 2026-03-01, changed 2026-04-20)");
    // The folder open is peripheral/work; the edit reaches a memory outside it too.
    const fixed = "# Launch\n\nThe launch is on 2026-06-10.\n";
    const refused = await step(dream, [{ do: "edit", path: "peripheral/work/launch.md", content: fixed }]);
    expect(refused.text).toContain("the new text leaves out 2026-05-02.");
    await step(dream, [{ do: "edit", path: "peripheral/work/launch.md", content: fixed, dropped: true }]);
    expect(read("peripheral/work/launch.md")).toBe(fixed);
  });

  it("changes one part of a memory and leaves the rest as it is", async () => {
    const was = "# Launch\n\nThe launch is in May.\nGrace Lin runs it.\n";
    writeMemory(root, "peripheral/launch.md", was, "launch");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    // Words that are not in the memory change nothing.
    expect((await step(dream, [{ do: "edit", path: "peripheral/launch.md", old_text: "in April", new_text: "in June" }])).text).toContain("Not done");
    // A part that would leave nothing is refused, and the memory stays as it was.
    expect((await step(dream, [{ do: "edit", path: "peripheral/launch.md", old_text: was, new_text: "" }])).text).toContain("that would leave nothing");
    expect(read("peripheral/launch.md")).toBe(was);
    // One part changed, one line added at the end.
    await step(dream, [
      { do: "edit", path: "peripheral/launch.md", old_text: "in May", new_text: "in June" },
      { do: "edit", path: "peripheral/launch.md", new_text: "Venue: the old mill." },
    ]);
    expect(read("peripheral/launch.md")).toBe("# Launch\n\nThe launch is in June.\nGrace Lin runs it.\nVenue: the old mill.\n");
  });

  it("gives a folder its line, by edit or with the action that sorts it", async () => {
    writeMemory(root, "peripheral/work/a.md", "# A\n\nOne.\n", "a");
    writeMemory(root, "peripheral/b.md", "# B\n\nTwo.\n", "b");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    // Core is reviewed once the work folder has been read, then peripheral's turn comes.
    expect((await step(dream, [{ do: "edit", path: "peripheral/work/work.md", content: "Notes from work." }])).text).toContain("Dream, core: peripheral/work/");
    expect(read("peripheral/work/work.md")).toBe("# Work\n\nNotes from work.\n\n- [[a]] — a\n");
    expect((await step(dream, [])).text).toContain("Dream, folder 2 of 2: peripheral/");
    await step(dream, [{ do: "move", path: "peripheral/b.md", to: "peripheral/work", about: "Everything from work." }]);
    expect(read("peripheral/work/work.md")).toContain("# Work\n\nEverything from work.\n\n- [[a]] — a\n");
    expect(read("peripheral/work/work.md")).toContain("[[b]]");
  });
});

describe("dream: moving a whole folder", () => {
  it("moves it with everything in it into a folder it makes, and the dream goes on from there", async () => {
    writeMemory(root, "peripheral/spanish/deep/words.md", "# Words\n\nTen words.\n", "words");
    writeMemory(root, "peripheral/spanish/sheet.md", "# Sheet\n\nSee [[peripheral/spanish/deep/words]].\n", "sheet");
    writeMemory(root, "peripheral/videos/clip.md", "# Clip\n\nA clip.\n", "clip");
    const dream = new Dream(home, root, rewind);
    const removed: string[] = [];
    await step(dream); // the folders in peripheral, to be sorted
    await step(dream, []); // reading spanish/deep, inside the folder that moves
    const reply = await dream.call(
      [
        { do: "move", path: "peripheral/spanish", to: "peripheral/school/languages", about: "Language classes." },
        { do: "move", path: "peripheral/videos", to: "peripheral/projects" },
      ],
      "t",
      (rel) => removed.push(rel),
      reaches,
    );
    expect(reply.text).not.toContain("Not done");
    expect(reply.text).toContain("Dream, folder 2 of 7: peripheral/school/languages/spanish/");
    expect(listFiles(root)).toEqual(expect.arrayContaining(["peripheral/school/languages/spanish/deep/words.md", "peripheral/projects/videos/clip.md"]));
    expect(listFiles(root).some((rel) => rel.startsWith("peripheral/spanish/") || rel.startsWith("peripheral/videos/"))).toBe(false);
    expect(removed).toContain("peripheral/spanish/deep/words.md");
    expect(read("peripheral/school/languages/languages.md")).toContain("# Languages\n\nLanguage classes.\n\n- [[spanish]]");
    expect(read("peripheral/peripheral.md")).toContain("[[school]]");
    expect(read("peripheral/peripheral.md")).not.toContain("[[spanish]]");
    expect(read("peripheral/school/languages/spanish/sheet.md")).not.toContain("peripheral/spanish/");
    // Every folder is still read once, and the dream ends.
    const seen: string[] = [];
    let next = reply;
    while (!next.finished) {
      const folder = /Dream, folder \d+ of \d+: ([^\n ]+)/.exec(next.text)?.[1];
      if (folder) seen.push(folder);
      next = await step(dream, []);
    }
    expect(seen).toEqual(["peripheral/school/languages/spanish/", "peripheral/projects/videos/", "peripheral/school/", "peripheral/projects/"]);
  });

  it("moves a memory from a folder not yet read, and reads it where it is now", async () => {
    writeMemory(root, "peripheral/a/x.md", "# X\n\nOne.\n", "x");
    writeMemory(root, "peripheral/loose.md", "# Loose\n\nA loose note.\n", "loose");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    let reply = await step(dream, [{ do: "move", path: "peripheral/loose.md", to: "peripheral/new", about: "New things." }]);
    let text = "";
    while (!reply.finished) {
      text += reply.text;
      reply = await step(dream, []);
    }
    expect(text).toContain("=== peripheral/new/loose.md");
  });

  it("refuses a move that cannot be, and makes no folder for it", async () => {
    writeMemory(root, "peripheral/a/x.md", "# X\n\nOne.\n", "x");
    writeMemory(root, "peripheral/b/a/y.md", "# Y\n\nTwo.\n", "y");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    const before = listFiles(root);
    for (const [from, to] of [["peripheral/a", "peripheral/a/new"], ["peripheral/a", "peripheral/b"], ["peripheral/a", "peripheral"], ["peripheral", "peripheral/b"], ["peripheral/a", "elsewhere"], ["peripheral/a", "peripheral/c.md"]]) {
      expect((await step(dream, [{ do: "move", path: from!, to: to! }])).text).toContain("Not done");
    }
    expect((await step(dream, [{ do: "group", folder: "g", about: "G.", paths: ["peripheral/a", "peripheral/b"] }])).text).toContain("is a folder");
    expect(listFiles(root)).toEqual(before);
  });
});

describe("dream: sorting folders on the way down", () => {
  const greta = () => {
    writeMemory(root, "peripheral/gretas-homes/flat.md", "# Flat\n\nGreta's flat is in Lisbon.\n", "flat");
    writeMemory(root, "peripheral/gretas-dates/first.md", "# First date\n\nPizza on 2026-11-02.\n", "first");
    writeMemory(root, "peripheral/greta-wishlist/scarf.md", "# Scarf\n\nA green scarf.\n", "scarf");
    writeMemory(root, "peripheral/notes.md", "# Notes\n\nSee [[gretas-dates]] and [[first]].\n", "notes");
  };

  it("shows a folder's subfolders before reading them, and gathers scattered ones into one folder", async () => {
    greta();
    const dream = new Dream(home, root, rewind);
    const first = await step(dream);
    expect(first.text).toContain("Dream, sorting folders: peripheral/ holds 3 folders.");
    expect(first.text).toContain("peripheral/gretas-homes/ (1 memory)");
    expect(first.text).toContain("  flat.md — Flat");
    expect(first.text).toContain("- peripheral/notes.md — Notes");
    expect(dream.progress()!.now).toEqual(["peripheral/peripheral.md"]);
    // Left unanswered, the dream picks up at the same step.
    expect((await step(dream)).text).toContain("Dream, sorting folders: peripheral/");

    const reply = await step(dream, [
      { do: "move", path: "peripheral/gretas-homes", to: "peripheral/greta", about: "Everything about Greta." },
      { do: "move", path: "peripheral/gretas-dates", to: "peripheral/greta" },
      { do: "move", path: "peripheral/greta-wishlist", to: "peripheral/greta" },
      { do: "rename", path: "peripheral/greta/gretas-homes", name: "Homes" },
      { do: "rename", path: "peripheral/greta/gretas-dates", name: "dates" },
    ]);
    expect(reply.text).not.toContain("Not done");
    expect(listFiles(root)).toEqual(expect.arrayContaining(["peripheral/greta/homes/flat.md", "peripheral/greta/dates/first.md", "peripheral/greta/greta-wishlist/scarf.md"]));
    expect(read("peripheral/greta/greta.md")).toContain("Everything about Greta.");
    expect(read("peripheral/greta/dates/dates.md")).toContain("# Dates");
    expect(read("peripheral/notes.md")).toContain("[[dates]]");
    // The new folder's own subfolders are sorted next, before any of them is read; then every folder is read once.
    expect(reply.text).toContain("Dream, sorting folders: peripheral/greta/ holds 3 folders.");
    const seen: string[] = [];
    let next = await step(dream, []);
    while (!next.finished) {
      const folder = /Dream, folder \d+ of \d+: ([^\n ]+)/.exec(next.text)?.[1];
      if (folder) seen.push(folder);
      next = await step(dream, []);
    }
    // peripheral/greta itself holds only folders and has its description, so there is nothing in it to read.
    expect(seen.sort()).toEqual(["peripheral/", "peripheral/greta/dates/", "peripheral/greta/greta-wishlist/", "peripheral/greta/homes/"]);
  });

  it("merges one folder into another, with links to it, and a folder into the one it sits in", async () => {
    greta();
    writeMemory(root, "peripheral/gretas-dates/places/pizza.md", "# Pizza place\n\nOn Main Street.\n", "pizza");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    const removed: string[] = [];
    const reply = await dream.call(
      [
        { do: "merge", path: "peripheral/gretas-dates", into: "peripheral/gretas-homes", about: "Greta: homes and dates." },
        { do: "merge", path: "peripheral/gretas-homes/places", into: "peripheral/gretas-homes" },
      ],
      "t",
      (rel) => removed.push(rel),
      reaches,
    );
    expect(reply.text).not.toContain("Not done");
    expect(listFiles(root).filter((rel) => rel.startsWith("peripheral/gretas-")).sort()).toEqual([
      "peripheral/gretas-homes/first.md",
      "peripheral/gretas-homes/flat.md",
      "peripheral/gretas-homes/gretas-homes.md",
      "peripheral/gretas-homes/pizza.md",
    ]);
    expect(fs.existsSync(path.join(root, "peripheral", "gretas-dates"))).toBe(false);
    expect(removed).toEqual(expect.arrayContaining(["peripheral/gretas-dates/first.md", "peripheral/gretas-dates/gretas-dates.md", "peripheral/gretas-dates/places/pizza.md"]));
    expect(read("peripheral/notes.md")).toContain("See [[gretas-homes]] and [[first]].");
    expect(read("peripheral/peripheral.md")).not.toContain("gretas-dates");
    expect(read("peripheral/gretas-homes/gretas-homes.md")).toContain("Greta: homes and dates.");
    expect(read("peripheral/gretas-homes/gretas-homes.md")).not.toContain("[[places]]");
    let next = reply;
    while (!next.finished) next = await step(dream, []);
  });

  it("refuses a merge or rename that cannot be, and changes nothing", async () => {
    writeMemory(root, "peripheral/a/x.md", "# X\n\nOne.\n", "x");
    writeMemory(root, "peripheral/b/x.md", "# X again\n\nTwo.\n", "x");
    writeMemory(root, "peripheral/b/inner/y.md", "# Y\n\nThree.\n", "y");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    const before = listFiles(root);
    const tries: Action[] = [
      { do: "merge", path: "peripheral/a", into: "peripheral/b" }, // both hold x.md
      { do: "merge", path: "peripheral/b", into: "peripheral/b/inner" },
      { do: "merge", path: "peripheral/a", into: "peripheral/a" },
      { do: "merge", path: "peripheral", into: "peripheral/a" },
      { do: "merge", path: "peripheral/a/x.md", into: "peripheral/b" },
      { do: "merge", path: "peripheral/a", into: "peripheral/nowhere" },
      { do: "rename", path: "peripheral/a", name: "b" },
      { do: "rename", path: "peripheral/a", name: "a" },
      { do: "rename", path: "peripheral/a", name: "  " },
    ];
    for (const action of tries) expect((await step(dream, [action])).text).toContain("Not done");
    expect((await step(dream, [{ do: "rename", path: "peripheral/a", name: "b" }])).text).toContain('merge "peripheral/a" into it');
    expect(listFiles(root)).toEqual(before);
  });
});

describe("dream: core", () => {
  it("is the last step, shown in full, and is rewritten whole", async () => {
    fs.writeFileSync(path.join(root, "CORE.md"), "Replies are short.\n");
    writeMemory(root, "peripheral/school.md", "# School\n\nStudies ancient economics.\n", "school");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    const last = await step(dream, []);
    expect(last.finished).toBe(false);
    expect(last.text).toContain("Dream, last step: core.");
    expect(last.text).toContain("=== CORE.md (3 words)\nReplies are short.");
    // Left unanswered, the dream picks up at core again.
    expect((await step(dream)).text).toContain("Dream, last step: core.");
    const done = await step(dream, [{ do: "core", content: "Replies are short.\nThe user studies ancient economics: [[school]]." }]);
    expect(done.finished).toBe(true);
    expect(done.text).toContain("edited 0. Core changed.");
    expect(read("CORE.md")).toBe("Replies are short.\nThe user studies ancient economics: [[school]].\n");
  });

  it("changes one part of core", async () => {
    fs.writeFileSync(path.join(root, "CORE.md"), "Replies are short.\nThe user is at school.\n");
    const dream = new Dream(home, root, rewind);
    await step(dream);
    const done = await step(dream, [
      { do: "core", old_text: "is at school", new_text: "studies ancient economics" },
      { do: "core", new_text: "Works on firefly." },
    ]);
    expect(done.finished).toBe(true);
    expect(read("CORE.md")).toBe("Replies are short.\nThe user studies ancient economics.\nWorks on firefly.\n");
  });

  it("says core is too long past its own, shorter length, and how to shorten it", async () => {
    fs.writeFileSync(path.join(root, "CORE.md"), "word ".repeat(LONG_CORE_WORDS));
    expect((await step(new Dream(home, root, rewind))).text).toContain(`=== CORE.md (${LONG_CORE_WORDS} words)`);
    fs.rmSync(path.join(home, "dream"), { recursive: true, force: true });
    fs.writeFileSync(path.join(root, "CORE.md"), "word ".repeat(LONG_CORE_WORDS + 1));
    const shown = (await step(new Dream(home, root, rewind))).text;
    expect(shown).toContain(`=== CORE.md (${LONG_CORE_WORDS + 1} words, too long)`);
    expect(shown).toContain(`Keep it under ${LONG_CORE_WORDS} words.`);
    expect(shown).toContain("move details into memories of their own");
  });

  it("ends the dream when core is right as it is", async () => {
    const dream = new Dream(home, root, rewind);
    // A memory with nothing in its folders goes straight to core.
    expect((await step(dream)).text).toContain("Dream, last step: core.");
    expect((await step(dream, [])).text).toContain("Nothing needed changing.");
  });
});

describe("dream: the walk", () => {
  it("reads one branch after another, deepest first, with core after each main folder", async () => {
    for (const rel of ["a/deep/x", "a/y", "b/z", "loose"]) writeMemory(root, `peripheral/${rel}.md`, `# ${rel}\n\nText.\n`, rel);
    const dream = new Dream(home, root, rewind);
    const seen: string[] = [];
    let reply = await step(dream);
    while (!reply.finished) {
      seen.push(/Dream, (folder \d+ of \d+: [^\n ]+|sorting folders: [^ ]+|core: [^ ]+|last step: core)/.exec(reply.text)![1]!);
      reply = await step(dream, []);
    }
    expect(seen).toEqual([
      "sorting folders: peripheral/",
      "folder 1 of 4: peripheral/a/deep/",
      "folder 2 of 4: peripheral/a/",
      "core: peripheral/a/",
      "folder 3 of 4: peripheral/b/",
      "core: peripheral/b/",
      "folder 4 of 4: peripheral/",
      "last step: core",
    ]);
  });
});

describe("dream: progress", () => {
  it("says what has been read and what is being read now, until the dream ends", async () => {
    writeMemory(root, "peripheral/work/launch.md", "# Launch\n\nSoon.\n", "launch");
    for (const name of ["one", "two", "three"]) writeMemory(root, `peripheral/${name}.md`, `# ${name}\n\nA note.\n`, name);
    const dream = new Dream(home, root, rewind);
    expect(dream.progress()).toBeUndefined();

    await step(dream);
    expect(dream.progress()).toMatchObject({ read: [], now: ["peripheral/work/launch.md"] });

    // Core comes up after a main folder; the folder still ahead is not counted as read.
    await step(dream, []);
    expect(dream.progress()!.now).toEqual(["CORE.md"]);
    expect(dream.progress()!.read.sort()).toEqual(["peripheral/work/launch.md", "peripheral/work/work.md"]);

    await step(dream, []);
    expect(dream.progress()!.now.sort()).toEqual(["peripheral/one.md", "peripheral/three.md", "peripheral/two.md"]);
    expect(dream.progress()!.read).toContain("CORE.md");

    // Memories grouped into a new folder were read before they moved, and so count as read where they are now.
    await step(dream, [{ do: "group", folder: "notes", about: "Notes.", paths: ["one", "two", "three"].map((n) => `peripheral/${n}.md`) }]);
    expect(dream.progress()!.now).toEqual(["CORE.md"]);
    expect(dream.progress()!.read).toEqual(expect.arrayContaining(["peripheral/peripheral.md", "peripheral/notes/one.md", "peripheral/work/launch.md"]));

    expect((await step(dream, [])).finished).toBe(true);
    expect(dream.progress()).toBeUndefined();
  });

  it("knows when the agent that was dreaming has stopped part-way", () => {
    const dream = new Dream(home, root, rewind);
    const here = new Set(["a", "b"]);
    const connected = (id: string) => here.has(id);
    // Nobody has stepped since the server started: only the time since the last step can tell.
    expect(dream.stopped(connected)).toBe(false);

    dream.steppedBy("a");
    expect(dream.stopped(connected)).toBe(false);
    // Another session doing something else changes nothing.
    dream.elsewhere("b");
    expect(dream.stopped(connected)).toBe(false);
    // The dreamer turning to something else has stopped, until it goes on.
    dream.elsewhere("a");
    expect(dream.stopped(connected)).toBe(true);
    dream.steppedBy("a");
    expect(dream.stopped(connected)).toBe(false);
    // And so has a dreamer that left.
    here.delete("a");
    expect(dream.stopped(connected)).toBe(true);
    dream.steppedBy("b");
    expect(dream.stopped(connected)).toBe(false);
  });
});
