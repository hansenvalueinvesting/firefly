import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { initMemory, memoryRoot, writeMemory } from "./memory.js";
import { SemanticIndex, chunksOf, findBest, findByLayers, keywordSearch, missingPhrases, stem, withDates, type Embedder } from "./search.js";
import { startServer } from "./server.js";

/**
 * A stand-in for the model: words that mean the same thing share a dimension,
 * so meaning search can be tested without downloading anything.
 */
const SAME = [
  ["girlfriend", "partner", "wife", "spouse"],
  ["release", "ship", "publish"],
  ["computer", "hardware", "machine"],
];
const DIM = SAME.length;
function fakeEmbedder(): Embedder & { calls: number; texts: number } {
  const fake = {
    model: "fake",
    calls: 0,
    texts: 0,
    async embed(texts: string[]) {
      fake.calls++;
      fake.texts += texts.length;
      return texts.map((text) => {
        const v = new Float32Array(DIM);
        for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
          const at = SAME.findIndex((group) => group.includes(word));
          if (at !== -1) v[at] += 1;
        }
        const norm = Math.hypot(...v) || 1;
        return v.map((x) => x / norm);
      });
    },
  };
  return fake;
}

let home: string;
let root: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-search-"));
  initMemory(home);
  root = memoryRoot(home);
  writeMemory(root, "peripheral/people/ellis.md", "# Ellis\nAlex's girlfriend. They met in college.\n", "Ellis");
  writeMemory(root, "peripheral/release-steps.md", "# Releases\nBump the version, then ship it to npm.\n", "How releases go");
  writeMemory(root, "peripheral/mac.md", "# The Mac mini\nThe machine has 24 GB of memory and runs the server.\n", "The Mac");
  writeMemory(root, "peripheral/notes.md", "# Notes\nMemory memory memory. Nothing about anything else.\n", "Notes");
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("search by words", () => {
  it("weights rare words above common ones, and names the words no memory has", () => {
    for (const name of ["one", "two", "three", "four"]) writeMemory(root, `peripheral/${name}.md`, `About memory, ${name}.\n`, name);
    const result = keywordSearch(root, "college memory");
    // "college" is in one memory, "memory" in most: the rare word wins even against three mentions of the common one.
    expect(result.hits[0]!.path).toBe("peripheral/people/ellis.md");
    expect(result.unknown).toEqual([]);
    expect(keywordSearch(root, "obsidian memory").unknown).toEqual(["obsidian"]);
  });

  it("finds other forms of a word, and longer words it starts", () => {
    expect(stem("memories")).toBe("memory");
    expect(stem("deploys")).toBe("deploy");
    expect(stem("glass")).toBe("glass");
    expect(keywordSearch(root, "releasing").hits).toEqual([]);
    expect(keywordSearch(root, "releases").hits[0]!.path).toBe("peripheral/release-steps.md");
    expect(keywordSearch(root, "ser").hits).toEqual([]); // too short to stand for longer words
    expect(keywordSearch(root, "girl").hits[0]!.path).toBe("peripheral/people/ellis.md");
  });

  it("looks past words that say nothing about which memory is meant", () => {
    // Little words are left out, unless they are all there is.
    expect(keywordSearch(root, "what is the college").hits.map((h) => h.path)).toEqual(["peripheral/people/ellis.md"]);
    expect(keywordSearch(root, "the").hits.length).toBeGreaterThan(0);
    // A word in most memories is left out when there are other words to go on.
    for (let i = 0; i < 8; i++) writeMemory(root, `peripheral/sam-${i}.md`, `Sam note ${i}.\n`, `Sam ${i}`);
    expect(keywordSearch(root, "sam college").hits.map((h) => h.path)).toEqual(["peripheral/people/ellis.md"]);
    expect(keywordSearch(root, "sam dating").hits).toEqual([]);
    // The eight notes, and peripheral's own memory, which describes them.
    expect(keywordSearch(root, "sam").hits.length).toBe(9);
  });

  it("counts only the words beside a folder memory's links, not the names they link to", () => {
    fs.writeFileSync(path.join(root, "peripheral", "people", "people.md"), "# People\n\n- [[ellis]] — Alex's partner\n");
    expect(keywordSearch(root, "ellis").hits.map((h) => h.path)).toEqual(["peripheral/people/ellis.md"]);
    expect(keywordSearch(root, "partner").hits.map((h) => h.path)).toEqual(["peripheral/people/people.md"]);
  });

  it("keeps a code such as CW-400 whole, so it does not find CW-200", () => {
    // The CW-200 memory says "CW" and "sensor" more often, so by its parts alone it would win.
    writeMemory(root, "peripheral/cw-200.md", "# CW-200\nThe CW sensor. CW sensor price is 95 pounds. CW 400 units sold.\n", "CW-200");
    writeMemory(root, "peripheral/pilot.md", "# Pilot\nThe pilot uses the CW-400 sensor at 120 pounds.\n", "Pilot");
    expect(keywordSearch(root, "CW-400 sensor").hits[0]!.path).toBe("peripheral/pilot.md");
    expect(keywordSearch(root, "cw-200").hits[0]!.path).toBe("peripheral/cw-200.md");
    // A code matches only itself, and one no memory has is not named as unknown.
    expect(keywordSearch(root, "CW-40").hits.map((h) => h.path)).not.toContain("peripheral/notes.md");
    expect(keywordSearch(root, "CW-999 sensor").unknown).toEqual(["999"]);
  });
});

describe("names no memory holds", () => {
  it("reports a name whose words are saved but never together", () => {
    writeMemory(root, "peripheral/job.md", "# Job\nStarted as Senior Software Engineer in May, leading 4 engineers.\n", "Job");
    expect(missingPhrases(root, "engineers I lead as Software Engineer Manager")).toEqual(["Software Engineer Manager"]);
    expect(missingPhrases(root, "team as Senior Software Engineers")).toEqual([]);
    expect(missingPhrases(root, 'the "Mac mini" memory')).toEqual([]);
    expect(missingPhrases(root, 'the "Mac studio" memory')).toEqual(["Mac studio"]);
    expect(missingPhrases(root, "how many engineers do I lead")).toEqual([]);
    expect(missingPhrases(root, "Ellis. Alex")).toEqual([]);
  });
});

describe("search by meaning", () => {
  it("cuts a memory into pieces along its lines, each carrying the memory's name", () => {
    const long = `# Topic\n\n${Array.from({ length: 30 }, (_, i) => `- point ${i} with a few more words`).join("\n")}\n`;
    const chunks = chunksOf("peripheral/work/topic.md", long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.startsWith("work topic\n"))).toBe(true);
    expect(chunks[0]).toContain("Topic: - point 0");
    expect(chunksOf("peripheral/empty.md", "")).toEqual(["empty"]);
  });

  it("finds a memory by meaning when it shares no word with the question", async () => {
    const embedder = fakeEmbedder();
    const index = new SemanticIndex(root, path.join(home, "search.json"), async () => embedder);
    const found = await findByLayers(root, "who is his spouse", index);
    expect(found).toMatchObject({
      path: "peripheral/people/ellis.md",
      folder: false,
      semantic: true,
      unknown: ["spouse"],
    });
    expect(found!.line).toContain("girlfriend");
  });

  it("keeps vectors on disk and works out only what changed", async () => {
    const embedder = fakeEmbedder();
    const file = path.join(home, "search.json");
    await new SemanticIndex(root, file, async () => embedder).refresh();
    const first = embedder.texts; // core, the four memories and the two folders' own, one piece each
    expect(first).toBe(7);

    // A fresh start reads what was kept and works out nothing again.
    const again = new SemanticIndex(root, file, async () => embedder);
    await again.refresh();
    expect(embedder.texts).toBe(first);

    writeMemory(root, "peripheral/mac.md", "# The Mac mini\nA different computer now.\n", "The Mac");
    fs.rmSync(path.join(root, "peripheral", "notes.md"));
    await again.refresh();
    expect(embedder.texts).toBe(first + 1);
    const kept = JSON.parse(fs.readFileSync(file, "utf8")) as { docs: Record<string, unknown> };
    expect(Object.keys(kept.docs).sort()).toEqual([
      "CORE.md",
      "peripheral/mac.md",
      "peripheral/people/ellis.md",
      "peripheral/people/people.md",
      "peripheral/peripheral.md",
      "peripheral/release-steps.md",
    ]);
  });

  it("searches by words alone when the model cannot load", async () => {
    const index = new SemanticIndex(root, path.join(home, "search.json"), async () => {
      throw new Error("no model");
    });
    const found = await findByLayers(root, "college", index);
    expect(found).toMatchObject({ path: "peripheral/people/ellis.md", semantic: false });
  });

  it("writes nothing once closed", async () => {
    const file = path.join(home, "search.json");
    const index = new SemanticIndex(root, file, async () => fakeEmbedder());
    await index.close();
    await index.refresh();
    expect(fs.existsSync(file)).toBe(false);
  });
});

const seedTopics = () => {
  writeMemory(root, "peripheral/family/family.md", "# Family\nAlex's parents and brother.\n");
  writeMemory(root, "peripheral/family/mom.md", "# Mom\nLives in Toronto. Birthday in March.\n");
  writeMemory(root, "peripheral/family/dad.md", "# Dad\nLives in Toronto. Likes fishing.\n");
  writeMemory(root, "peripheral/family/brother.md", "# Brother\nStudies in Toronto.\n");
};

describe("searching in layers", () => {
  it("goes into a folder when one thing inside clearly fits, and lands on it", async () => {
    seedTopics();
    const found = await findByLayers(root, "fishing");
    expect(found).toMatchObject({ path: "peripheral/family/dad.md", folder: false });
  });

  it("stops at the folder when several things inside fit about equally: the topic is the folder", async () => {
    seedTopics();
    const found = await findByLayers(root, "Toronto");
    expect(found).toMatchObject({ path: "peripheral/family/family.md", folder: true });
  });

  it("stops at a folder whose own memory is what fits", async () => {
    seedTopics();
    expect(await findByLayers(root, "parents")).toMatchObject({ path: "peripheral/family/family.md", folder: true });
  });

  it("keeps each step of the walk: the options weighed, the pick and why", async () => {
    seedTopics();
    writeMemory(root, "peripheral/coffee.md", "# Coffee\nOat milk latte.\n");
    const fishing = await findByLayers(root, "fishing");
    expect(fishing?.steps.map((s) => [s.folder, s.picked, s.outcome])).toEqual([
      ["peripheral/", "peripheral/family/family.md", "in"],
      ["peripheral/family/", "peripheral/family/dad.md", "landed"],
    ]);
    expect(fishing?.steps[0]?.options[0]).toMatchObject({ path: "peripheral/family/family.md", folder: true });
    const toronto = await findByLayers(root, "Toronto");
    expect(toronto?.steps.at(-1)).toMatchObject({ folder: "peripheral/family/", outcome: "tie" });
    expect(toronto?.steps.at(-1)?.options.length).toBe(3);
    expect(toronto?.steps.at(-1)?.picked).toBeUndefined();
  });

  it("names a close second, as the best memory in it", async () => {
    writeMemory(root, "peripheral/home/notes.md", "# Home notes\nThe boiler is old.\n");
    writeMemory(root, "peripheral/work/notes.md", "# Work notes\nThe laptop is old.\n");
    const found = await findByLayers(root, "old");
    expect([found!.path, found!.runnerUp].sort()).toEqual(["peripheral/home/notes.md", "peripheral/work/notes.md"]);
  });

  it("finds nothing when nothing fits, and never lands on core", async () => {
    expect(await findByLayers(root, "zebra")).toBeUndefined();
    writeMemory(root, "CORE.md", "The wifi password is on the router.\n");
    expect(await findByLayers(root, "wifi password")).toBeUndefined();
  });
});

describe("the best match of all", () => {
  it("takes the one memory with the highest score, where the walk would stop at the folder, and names the others", async () => {
    seedTopics();
    const toronto = await findBest(root, "Toronto");
    expect(toronto).toMatchObject({ folder: false });
    expect(toronto!.steps).toHaveLength(1);
    expect(toronto!.steps[0]).toMatchObject({ outcome: "best", picked: toronto!.path });
    expect(toronto!.steps[0]!.options[0]!.path).toBe(toronto!.path);
    expect(toronto!.also.length).toBeGreaterThan(0);
    expect(toronto!.also).not.toContain(toronto!.path);
    expect(toronto!.also.every((p) => !p.endsWith("/family.md"))).toBe(true);
  });

  it("takes the best memory inside a folder whose own memory scores highest, and the folder when nothing inside fits", async () => {
    seedTopics();
    expect(await findBest(root, "parents")).toMatchObject({ path: "peripheral/family/family.md", folder: true });
    writeMemory(root, "peripheral/family/visit.md", `# Visit\nThe parents come in June. ${"They stay a week and see the town. ".repeat(6)}\n`);
    expect(await findBest(root, "parents")).toMatchObject({ path: "peripheral/family/visit.md", folder: false });
  });

  it("makes relative times exact before searching", async () => {
    const now = new Date(2026, 11, 17);
    expect(withDates("the show next year", now)).toBe("the show 2027");
    expect(withDates("sales last month", now)).toBe("sales November 2026");
    expect(withDates("what happened yesterday", now)).toBe("what happened 2026-12-16");
    writeMemory(root, "peripheral/show-2026.md", "# Show 2026\nWe had a stand at the show.\n");
    writeMemory(root, "peripheral/show-2027.md", "# Show 2027\nWe will have a stand at the show.\n");
    expect((await findBest(root, "the show next year", undefined, undefined, now))?.path).toBe("peripheral/show-2027.md");
  });

  it("lands on the memory named exactly what was asked", async () => {
    writeMemory(root, "peripheral/pump.md", "# Pump\nIt is in the shed.\n");
    writeMemory(root, "peripheral/pump-orders.md", "# Pump orders\nPump, pump and pump: three pump orders for the pump.\n");
    expect((await findBest(root, "pump"))?.path).toBe("peripheral/pump.md");
  });

  it("finds nothing when nothing fits, and never lands on core", async () => {
    expect(await findBest(root, "zebra")).toBeUndefined();
    writeMemory(root, "CORE.md", "The wifi password is on the router.\n");
    expect(await findBest(root, "wifi password")).toBeUndefined();
  });
});

describe("enlighten by what is asked", () => {
  it("answers by meaning through the server, with the path and the memory", async () => {
    const server = await startServer({ home, port: 0, semantic: async () => fakeEmbedder() });
    const client = new Client({ name: "t", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    try {
      const text = async (query: string) =>
        ((await client.callTool({ name: "enlighten", arguments: { path: query } })).content as Array<{ text: string }>)
          .map((c) => c.text)
          .join("\n");
      const found = await text("his spouse");
      expect(found).toContain("Memory: peripheral/people/ellis.md");
      expect(found).not.toContain("Found by");
      expect(found).toContain("No memory has the word: spouse.");
      expect(found).toContain("Alex's girlfriend. They met in college.");
      expect(await text("zebra")).toBe('Nothing is saved on "zebra". Say so, and do not guess. If it could be public knowledge and you have a search tool, look it up there.');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
