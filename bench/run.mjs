#!/usr/bin/env node
// firefly recall benchmark.
// Runs every question in a set, N times, against firefly and against Claude Code's
// built-in memory, at each memory size, and reports accuracy, consistency, tokens and time.
//
//   node bench/run.mjs [--set clearwater-1] [--sizes 20,50,100] [--trials 5]
//                      [--model claude-haiku-5-5] [--systems firefly,claude]
//                      [--questions f1,c2] [--concurrency 3]
//
// Each answer comes from a fresh, non-interactive Claude Code session that sees only
// that system's memory: no skills, no other MCP servers, no web, no other settings.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(here);
const { values: opt } = parseArgs({
  options: {
    set: { type: "string", default: "clearwater-1" },
    sizes: { type: "string", default: "20,50,100" },
    trials: { type: "string", default: "5" },
    model: { type: "string", default: "claude-haiku-5-5" },
    systems: { type: "string", default: "firefly,claude" },
    questions: { type: "string" },
    concurrency: { type: "string", default: "3" },
    port: { type: "string", default: "7178" },
    label: { type: "string" },
    remark: { type: "string" },
    firefly: { type: "string" },
  },
});
const sizes = opt.sizes.split(",").map(Number);
const systems = opt.systems.split(",");
const trials = Number(opt.trials);
const port = Number(opt.port);
const version = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8")).version;

// ------------------------------------------------------------------ the set
const setDir = path.join(here, "sets", opt.set);
let questions = JSON.parse(fs.readFileSync(path.join(setDir, "questions.json"), "utf8"));
if (opt.questions) questions = questions.filter((q) => opt.questions.split(",").includes(q.id));
const memories = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".md")) {
      const [, fm, body] = fs.readFileSync(p, "utf8").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
      memories.push({
        rel: path.relative(path.join(setDir, "memories"), p),
        name: path.basename(p, ".md"),
        tier: Number(fm.match(/tier: (\d+)/)[1]),
        description: fm.match(/description: (.*)/)[1],
        date: fm.match(/date: (\S+)/)?.[1] ?? "",
        body: body.trim(),
      });
    }
  }
})(path.join(setDir, "memories"));
// Saved in date order, as they would have been in real use (sets without dates keep path order).
memories.sort((a, b) => a.date.localeCompare(b.date) || a.rel.localeCompare(b.rel));
const folderInfo = JSON.parse(fs.readFileSync(path.join(setDir, "folders.json"), "utf8"));

// ------------------------------------------------------------------ work area
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const work = path.join(here, "work", opt.label ? `${stamp}-${opt.label}` : stamp);
fs.mkdirSync(work, { recursive: true });

// ------------------------------------------------------------------ firefly side
let server;
async function startFirefly() {
  const home = path.join(work, "firefly-home");
  server = spawn(process.execPath, [path.join(opt.firefly ?? repo, "dist", "cli.js"), "serve", "--dir", home, "--port", String(port), "--no-open"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stderr.on("data", () => {});
  server.stdout.on("data", () => {});
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://localhost:${port}/api/fireflies`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("firefly did not start");
}

async function mcpClient(name) {
  const sdk = path.join(repo, "node_modules", "@modelcontextprotocol", "sdk", "dist", "esm", "client");
  const { Client } = await import(path.join(sdk, "index.js"));
  const { StreamableHTTPClientTransport } = await import(path.join(sdk, "streamableHttp.js"));
  const client = new Client({ name: "bench-loader", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp/${name}`)));
  return client;
}

async function loadFirefly(size) {
  const name = `size${size}`;
  const r = await fetch(`http://localhost:${port}/api/fireflies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!r.ok) throw new Error(`could not add firefly ${name}: ${await r.text()}`);
  const client = await mcpClient(name);
  const call = async (tool, args) => {
    const res = await client.callTool({ name: tool, arguments: args });
    const text = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${tool} ${JSON.stringify(args).slice(0, 80)}: ${text}`);
    return text;
  };
  const described = new Set();
  for (const m of memories.filter((m) => m.tier <= size)) {
    await call("write", { path: `peripheral/${m.rel}`, content: m.body });
    // Describe each new folder, as firefly asks, the same way an agent would.
    let folder = path.dirname(m.rel);
    while (folder !== ".") {
      if (!described.has(folder)) {
        described.add(folder);
        const own = `peripheral/${folder}/${path.basename(folder)}.md`;
        const heading = (await call("enlighten", { path: own })).split("\n").find((l) => l.startsWith("# "));
        if (heading && folderInfo[folder]) await call("modify", { path: own, old_text: heading, new_text: `${heading}\n\n${folderInfo[folder]}` });
      }
      folder = path.dirname(folder);
    }
  }
  await client.close();
  return { mcp: { mcpServers: { firefly: { type: "http", url: `http://localhost:${port}/mcp/${name}` } } } };
}

// ------------------------------------------------------------------ Claude built-in memory side
const TYPE = (rel) => (rel.startsWith("rules/") ? "feedback" : rel.startsWith("people/") || rel.startsWith("team/") ? "user" : "project");
function loadClaude(size) {
  const dir = path.join(work, `claude-memory-${size}`);
  fs.mkdirSync(dir, { recursive: true });
  const index = [];
  for (const m of memories.filter((m) => m.tier <= size)) {
    const title = m.body.split("\n")[0].replace(/^#\s*/, "");
    fs.writeFileSync(
      path.join(dir, `${m.name}.md`),
      `---\nname: ${m.name}\ndescription: ${m.description}\nmetadata:\n  type: ${TYPE(m.rel)}\n---\n\n${m.body}\n`,
    );
    index.push(`- [${title}](${m.name}.md) — ${m.description}`);
  }
  fs.writeFileSync(path.join(dir, "MEMORY.md"), index.join("\n") + "\n");
  return { dir };
}

// ------------------------------------------------------------------ one answer
const PROMPT = (q) =>
  `${q.q}\n\nAnswer from your memory. Reply with only the answer, in one short line, with no explanation. ` +
  `If your memory does not contain the answer, reply exactly: NOT SAVED`;

function ask(system, setup, q) {
  const cwd = path.join(work, "cwd", `${system}`);
  fs.mkdirSync(cwd, { recursive: true });
  const args = [
    "-p", PROMPT(q),
    "--model", opt.model,
    "--output-format", "json",
    "--no-session-persistence",
    "--setting-sources", "project",
    "--strict-mcp-config",
    "--disable-slash-commands",
  ];
  const env = { ...process.env };
  if (system === "firefly") {
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
    args.push("--tools", "", "--mcp-config", JSON.stringify(setup.mcp), "--allowedTools", "mcp__firefly__enlighten",
      "--disallowedTools", "mcp__firefly__write,mcp__firefly__modify,mcp__firefly__delete,mcp__firefly__move,mcp__firefly__rewind,mcp__firefly__review");
  } else {
    args.push(
      "--tools", "Read,Grep,Glob",
      "--allowedTools", "Read,Grep,Glob",
      "--add-dir", setup.dir,
      "--settings", JSON.stringify({ autoMemoryEnabled: true, autoMemoryDirectory: setup.dir }),
    );
  }
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn("claude", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", () => {
      const wall = Date.now() - started;
      try {
        const j = JSON.parse(out);
        const u = j.usage ?? {};
        resolve({
          answer: String(j.result ?? "").trim(),
          error: j.is_error ? j.subtype : undefined,
          tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0),
          usage: u,
          cost_usd: j.total_cost_usd,
          turns: j.num_turns,
          ms: j.duration_ms ?? wall,
          wall_ms: wall,
        });
      } catch {
        resolve({ answer: "", error: `no result: ${(err || out).slice(0, 300)}`, tokens: 0, ms: wall, wall_ms: wall });
      }
    });
  });
}

// ------------------------------------------------------------------ marking
const norm = (s) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
function mark(q, answer) {
  // Right if the answer contains the right value. The trap ("reject") is not used for
  // marking: models add context such as "£120, up from £95", which is still right.
  const a = norm(answer);
  if (q.not_saved) return a.includes("not saved");
  if (a.includes("not saved")) return false;
  if (q.starts) return q.starts.some((s) => a.replace(/^[^a-z0-9]+/, "").startsWith(norm(s)));
  return q.all.every((group) => group.some((alt) => a.includes(norm(alt))));
}

// Consistency: the share of questions whose trials all came out the same, all right or all wrong.
function consistency(answers) {
  const by = {};
  for (const a of answers) (by[a.q] ??= []).push(a.correct);
  const groups = Object.values(by);
  return Math.round((1000 * groups.filter((g) => g.every(Boolean) || !g.some(Boolean)).length) / groups.length) / 10;
}

// ------------------------------------------------------------------ run
async function pool(jobs, n) {
  let i = 0, done = 0;
  const results = new Array(jobs.length);
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < jobs.length) {
        const k = i++;
        results[k] = await jobs[k]();
        done++;
        if (done % 10 === 0 || done === jobs.length) process.stdout.write(`  ${done}/${jobs.length}\n`);
      }
    }),
  );
  return results;
}

if (opt.remark) {
  const saved = JSON.parse(fs.readFileSync(opt.remark, "utf8"));
  const byId = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(setDir, "questions.json"), "utf8")).map((q) => [q.id, q]));
  for (const run of saved.runs) {
    for (const a of run.answers) a.correct = mark(byId[a.q], a.answer);
    run.accuracy = Math.round((1000 * run.answers.filter((a) => a.correct).length) / run.answers.length) / 10;
    run.consistency = consistency(run.answers);
  }
  saved.remarked = new Date().toISOString();
  writeResults(saved, path.basename(opt.remark, ".json"));
  process.exit(0);
}
const report = { set: opt.set, firefly_version: version, firefly_dir: opt.firefly, model: opt.model, trials, started: new Date().toISOString(), runs: [] };
try {
  if (systems.includes("firefly")) await startFirefly();
  for (const size of sizes) {
    for (const system of systems) {
      const setup = system === "firefly" ? await loadFirefly(size) : loadClaude(size);
      console.log(`${system}, ${size} memories: ${questions.length} questions x ${trials} trials`);
      const jobs = [];
      for (let t = 1; t <= trials; t++) for (const q of questions) jobs.push(() => ask(system, setup, q).then((r) => ({ q: q.id, trial: t, ...r, correct: mark(q, r.answer) })));
      const answers = await pool(jobs, Number(opt.concurrency));
      const n = answers.length;
      const summary = {
        system,
        size,
        accuracy: Math.round((1000 * answers.filter((a) => a.correct).length) / n) / 10,
        consistency: consistency(answers),
        tokens_per_question: Math.round(answers.reduce((s, a) => s + a.tokens, 0) / n),
        seconds_per_question: Math.round(answers.reduce((s, a) => s + a.ms, 0) / n / 100) / 10,
        errors: answers.filter((a) => a.error).length,
      };
      console.log(`  -> ${summary.accuracy}% right, ${summary.consistency}% consistent, ${summary.tokens_per_question} tokens, ${summary.seconds_per_question} s per question`);
      report.runs.push({ ...summary, answers });
    }
  }
} finally {
  if (server) server.kill();
}
report.finished = new Date().toISOString();

// ------------------------------------------------------------------ save
writeResults(report, opt.label ?? version);

function writeResults(report, name) {
const resultsDir = path.join(here, "results");
fs.mkdirSync(resultsDir, { recursive: true });
fs.writeFileSync(path.join(resultsDir, `${name}.json`), JSON.stringify(report, null, 1));
const label = { firefly: "firefly", claude: "Claude built-in memory" };
const table = [
  `# Recall benchmark: firefly ${report.firefly_version}`,
  "",
  `Set ${report.set}, model ${report.model}, ${report.runs[0].answers.length / report.trials} questions x ${report.trials} trials per row. ${report.started.slice(0, 10)}.`,
  "",
  "| Memories | System | Accuracy | Consistency | Tokens per question | Seconds per question |",
  "|---|---|---|---|---|---|",
  ...report.runs.map((r) => `| ${r.size} | ${label[r.system]} | ${r.accuracy}% | ${r.consistency}% | ${r.tokens_per_question.toLocaleString("en-GB")} | ${r.seconds_per_question} |`),
  "",
  "Consistency: the share of questions whose trials all came out the same (all right or all wrong).",
  "",
];
fs.writeFileSync(path.join(resultsDir, `${name}.md`), table.join("\n"));
console.log("\n" + table.join("\n"));
}
