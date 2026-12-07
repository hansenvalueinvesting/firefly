#!/usr/bin/env node
// Replays questions against a firefly test memory left by a run, and prints what the
// agent asked firefly and what came back, to see why an answer went wrong.
//   node bench/trace.mjs <work dir> <size> <question ids> [tries]
// A firefly server must already be serving <work dir>/firefly-home on port 7178.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [work, size, ids, tries = "1"] = process.argv.slice(2);
const questions = JSON.parse(fs.readFileSync(path.join(here, "sets", "clearwater-1", "questions.json"), "utf8"));
const cwd = path.join(work, "cwd", "trace");
fs.mkdirSync(cwd, { recursive: true });

for (const id of ids.split(",")) {
  const q = questions.find((x) => x.id === id);
  for (let t = 0; t < Number(tries); t++) {
    const prompt = `${q.q}\n\nAnswer from your memory. Reply with only the answer, in one short line, with no explanation. If your memory does not contain the answer, reply exactly: NOT SAVED`;
    const args = ["-p", prompt, "--model", "claude-haiku-5-5", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
      "--setting-sources", "project", "--strict-mcp-config", "--disable-slash-commands", "--tools", "",
      "--mcp-config", JSON.stringify({ mcpServers: { firefly: { type: "http", url: `http://localhost:7178/mcp/size${size}` } } }),
      "--allowedTools", "mcp__firefly__enlighten",
      "--disallowedTools", "mcp__firefly__write,mcp__firefly__modify,mcp__firefly__delete,mcp__firefly__move,mcp__firefly__rewind,mcp__firefly__review"];
    const out = await new Promise((resolve) => {
      let s = "";
      const c = spawn("claude", args, { cwd, env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } });
      c.stdout.on("data", (d) => (s += d));
      c.on("close", () => resolve(s));
    });
    console.log(`\n===== ${id} (size ${size}, try ${t + 1}): ${q.q}`);
    for (const line of out.split("\n")) {
      let j;
      try { j = JSON.parse(line); } catch { continue; }
      if (j.type === "assistant") for (const c of j.message.content) {
        if (c.type === "tool_use") console.log(`ASK  ${JSON.stringify(c.input)}`);
        if (c.type === "text") console.log(`SAID ${c.text.slice(0, 200)}`);
      }
      if (j.type === "user") for (const c of j.message.content) {
        if (c.type === "tool_result") {
          const text = Array.isArray(c.content) ? c.content.map((x) => x.text).join(" | ") : String(c.content);
          console.log(`GOT  ${text.replace(/\n/g, " / ").slice(0, 420)}`);
        }
      }
    }
  }
}
