// Writes made-up memories, and the searches an agent would make for them, for training firefly's search model.
// Each "world" is one user's memory on its own theme. Nothing here comes from a benchmark or a real firefly.
// node bench/train/gen-worlds.mjs [--model sonnet] [--concurrency 4]
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const S = import.meta.dirname;
const OUT = path.resolve(S, "../work/train/worlds");
fs.mkdirSync(OUT, { recursive: true });
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? fallback : process.argv[i + 1]; };
const MODEL = arg("model", "sonnet");
const CONCURRENCY = Number(arg("concurrency", 4));
const BATCHES = 4, PER_BATCH = 20;

const WORLDS = [
  ["parent", "a parent of three who uses an assistant to run the household: school, clubs, meals, doctors, the car, holidays"],
  ["illustrator", "a freelance illustrator: clients, commissions, rates, invoices, tools, deadlines, an agent, exhibitions"],
  ["game-studio", "a four-person indie game studio: builds, milestones, a publisher, playtests, bugs, art pipeline, budget"],
  ["restaurant", "the owner of a 40-seat restaurant: suppliers, menu changes, staff rota, inspections, bookings, equipment"],
  ["phd", "a PhD student in marine biology: experiments, field trips, supervisor meetings, papers, funding, lab equipment"],
  ["renovation", "a couple renovating an old house: trades, quotes, permits, materials, room by room decisions, snags"],
  ["runner", "an amateur marathon runner: training plan, races, injuries, shoes, nutrition, a coach, a running club"],
  ["law-firm", "an office manager at a small law firm: matters by code, court dates, billing, IT, hiring, office policies"],
  ["wedding", "someone planning their wedding: venue, guests, suppliers, budget, family requests, timeline, travel"],
  ["open-source", "the maintainer of an open-source database library: releases, issues by number, contributors, CI, sponsors, design decisions"],
  ["candle-shop", "the founder of an online candle shop: products by SKU, suppliers, shipping, returns, ads, wholesale customers"],
  ["teacher", "a secondary school science teacher: classes, lesson plans, pupils' needs, exams, trips, department rules"],
  ["traveller", "a frequent traveller planning trips: itineraries, bookings, loyalty schemes, visas, preferences, past trips"],
  ["finances", "a person managing personal finances: accounts, mortgage, pension, tax, subscriptions, insurance, goals"],
  ["devops", "a platform engineer at a SaaS startup: services, incidents, deploy rules, on-call, cloud costs, vendors, runbooks"],
  ["podcast", "the producer of a weekly history podcast: episodes, guests, sponsors, editing workflow, equipment, listener numbers"],
  ["garden", "the coordinator of a community garden: plots, members, planting calendar, tools, council lease, events, pests"],
  ["novelist", "a novelist drafting a fantasy trilogy: characters, places, plot decisions, timeline, editor notes, word counts"],
  ["health", "a person managing a chronic condition and general health: medication, appointments, symptoms, diet, exercise, doctors"],
  ["car-restoration", "a hobbyist restoring a 1972 sports car: parts by number, suppliers, jobs done, measurements, club contacts, costs"],
  ["nonprofit", "the fundraising lead at a small literacy charity: donors, grants, campaigns, trustees, events, reporting deadlines"],
  ["estate-agent", "an estate agent: listings by address, buyers, viewings, offers, solicitors, fees, office targets"],
  ["band", "the manager of a touring folk band: gigs, venues, fees, van, merch, recording sessions, members' availability"],
  ["language-learner", "an adult learning Japanese and planning to move to Osaka: lessons, tutors, exams, apps, paperwork, housing"],
  ["farm", "the manager of a mixed family farm: fields by name, livestock, machinery, contractors, subsidies, vet visits"],
  ["clinic", "the practice manager of a small dental clinic: staff, suppliers, equipment servicing, compliance, patient policies (no patient names)"],
  ["student-society", "the president of a university robotics society: members, competitions, sponsors, budget, lab access, robot builds"],
  ["research-lab", "a product manager at a hardware startup making e-bike batteries: models by code, suppliers, test results, certifications, customers, pricing"],
];

const prompt = (theme, earlier) => `You are writing practice data for a memory system used by AI agents. Write ${PER_BATCH} memories that an AI assistant saved while working for ${theme}.

How memories look: an agent saves each fact in full sentences with the date and who said it. A memory has a short title and a body of 15 to 120 words. Some are one sentence. Some have a short bulleted list. Use concrete names, numbers, prices, codes and dates (2025 and 2026). Use made-up people and companies. Vary the style: some start with a date ("2026-03-04, the user said ..."), some end with who noted it, some are plain facts.

Make the set realistic and hard to search:
- Several memories must be about nearby things that are easy to confuse: an old and a new supplier, two products with similar codes, last year's and this year's event, a person and their company.
- A few memories record a change: what used to be true and what is true now.
- Cover many different parts of this user's life or work, in 5 to 8 folders.
${earlier.length ? `\nAlready written (do not repeat these, but you may write memories near them):\n${earlier.map((t) => `- ${t}`).join("\n")}\n` : ""}
For each memory also write what an agent would later type to find it or change it:
- "things": 2 searches that name the thing in 1 to 4 words, as differently as you can ("Kirklees pilot", "council trial").
- "questions": 2 full questions a user might ask whose answer is in this memory. Do not reuse the memory's own wording where a synonym works.
- "paraphrase": 1 search of 3 to 6 words that describes the memory without using its title's main words.
- "forget": 1 object with "say", what a user would say to have one fact removed ("forget that the deposit was 500 pounds"), and "sentence", that fact's sentence or list item copied exactly from the body.

Reply with JSON only, no code fence: {"memories":[{"folder":"short-folder-name","name":"file-name-in-kebab-case","title":"...","body":"...","things":["...","..."],"questions":["...","..."],"paraphrase":"...","forget":{"say":"...","sentence":"..."}}]}`;

function claude(text) {
  return new Promise((resolve) => {
    const cwd = path.join(OUT, "../cwd");
    fs.mkdirSync(cwd, { recursive: true });
    const child = spawn("claude", ["-p", "--model", MODEL, "--output-format", "json", "--no-session-persistence", "--setting-sources", "project", "--strict-mcp-config", "--disable-slash-commands", "--tools", ""],
      { cwd, env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }, stdio: ["pipe", "pipe", "pipe"] });
    const timer = setTimeout(() => child.kill("SIGTERM"), 15 * 60_000);
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stdin.end(text);
    child.on("close", () => { clearTimeout(timer); try { const j = JSON.parse(out); resolve({ text: String(j.result ?? ""), cost: j.total_cost_usd ?? 0 }); } catch { resolve({ text: "", cost: 0 }); } });
  });
}
const parse = (text) => { const a = text.indexOf("{"), b = text.lastIndexOf("}"); return JSON.parse(text.slice(a, b + 1)).memories; };

let cost = 0;
async function world([key, theme]) {
  const file = path.join(OUT, `${key}.json`);
  const have = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { key, theme, batches: [] };
  while (have.batches.length < BATCHES) {
    const earlier = have.batches.flat().map((m) => m.title);
    let memories;
    for (let attempt = 0; attempt < 3 && !memories; attempt++) {
      const r = await claude(prompt(theme, earlier));
      cost += r.cost;
      if (/hit your .*limit/i.test(r.text)) { console.log("usage limit reached; run again later to continue"); process.exit(2); }
      try { memories = parse(r.text).filter((m) => m && m.title && m.body && m.name); } catch { memories = undefined; }
    }
    if (!memories) { console.log(`${key}: batch ${have.batches.length + 1} failed three times, skipped`); break; }
    have.batches.push(memories);
    fs.writeFileSync(file, JSON.stringify(have, null, 1));
    console.log(`${key}: batch ${have.batches.length}/${BATCHES} (${memories.length} memories), cost so far $${cost.toFixed(2)}`);
  }
}
let i = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (i < WORLDS.length) await world(WORLDS[i++]); }));
console.log("done");
