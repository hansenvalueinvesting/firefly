#!/usr/bin/env node
// `node scripts/try-app.mjs <old> <new> <pictures>`: use firefly as a person on
// Windows or Linux would. Installs the build in <old>, opens it, saves a memory
// and finds it, checks that it opens at login, updates it to the build in
// <new>, and quits. Both are app/release folders built to look for updates at
// http://127.0.0.1:8765. For GitHub's machines: it installs firefly for real.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [older, newer, pictures] = process.argv.slice(2).map((dir) => path.resolve(dir));
const windows = process.platform === "win32";
const home = "http://127.0.0.1:7077";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const say = (text) => console.log(`ok  ${text}`);

async function until(what, test, seconds = 45) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) {
    const found = await Promise.resolve().then(test).catch(() => null);
    if (found) return found;
  }
  throw new Error(`Waited ${seconds} seconds: ${what}`);
}
const version = () => fetch(`${home}/api/info`, { signal: AbortSignal.timeout(2000) }).then(async (r) => (await r.json()).version);
const gone = () => version().then(() => false, () => true);

function picture(name) {
  const file = path.join(pictures, `${process.platform}-${name}.png`);
  if (!windows) return execFileSync("import", ["-window", "root", file]);
  execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height
[System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file}')`]);
}

async function agent(tool, args) {
  const client = new Client({ name: "try-app", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${home}/mcp`)));
  const reply = await client.callTool({ name: tool, arguments: args });
  await client.close();
  return JSON.stringify(reply.content);
}

fs.mkdirSync(pictures, { recursive: true });
if (!(await gone())) throw new Error("A firefly is running here already.");

// Updates come from here.
const read = (dir) => JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith(".json"))), "utf8"));
const latest = read(newer);
const file = windows ? "firefly-setup.exe" : "firefly.AppImage";
for (const one of Object.values(latest.platforms)) one.url = `http://127.0.0.1:8765/${file}`;
const updates = http.createServer((req, res) => {
  if (req.url === `/${file}`) fs.createReadStream(path.join(newer, file)).pipe(res);
  else res.setHeader("content-type", "application/json").end(JSON.stringify(latest));
}).listen(8765, "127.0.0.1");

// Install.
let program;
if (windows) {
  execFileSync(path.join(older, file), ["/S"]);
  program = path.join(process.env.LOCALAPPDATA, "firefly", "firefly.exe");
} else {
  program = path.join(os.homedir(), file);
  fs.copyFileSync(path.join(older, file), program);
  fs.chmodSync(program, 0o755);
}
if (!fs.existsSync(program)) throw new Error(`Not installed at ${program}`);
say("installed");

const open = (...args) => spawn(program, args, { detached: true, stdio: "ignore" }).unref();
open();
const before = await until("firefly to answer", version);
if (before !== read(older).version) throw new Error(`Answered as version ${before}`);
say(`opened, version ${before}`);
await sleep(6000);
picture("opened");

const autostart = windows
  ? () =>
      // For the whole computer when run as an administrator, as GitHub does; otherwise for the user.
      ["HKLM", "HKCU"]
        .map((root) => spawnSync("reg", ["query", `${root}\\Software\\Microsoft\\Windows\\CurrentVersion\\Run`, "/v", "firefly"], { encoding: "utf8" }))
        .map((asked) => asked.stdout)
        .join("")
  : () => fs.readFileSync(path.join(os.homedir(), ".config", "autostart", "firefly.desktop"), "utf8");
const login = await until("opening at login to be on", autostart, 5);
if (!login.includes(program) || !login.includes("--hidden")) throw new Error(`Opens at login wrongly: ${login}`);
say("opens at login");

await agent("remember", { topic: "lighthouse keeper", content: "The lighthouse keeper is called Oswin and starts at dusk." });
const found = await agent("enlighten", { path: "who looks after the lighthouse?" });
if (!found.includes("Oswin")) throw new Error(`The memory was not found: ${found}`);
say("saved a memory and found it");

open("--update");
await until(`version ${latest.version} to answer`, async () => (await version()) === latest.version, 90);
say(`updated to ${latest.version}`);
await sleep(6000);
picture("updated");
if (!(await agent("enlighten", { path: "lighthouse keeper" })).includes("Oswin")) throw new Error("The memory was lost in the update.");
say("kept its memory");

if (windows) {
  // Someone downloads the installer again while firefly is open.
  execFileSync(path.join(newer, file), ["/S"], { timeout: 60_000 });
  if (await gone()) open();
  await until("firefly to answer after installing over it", version);
  say("installed again while open");
}

// End the app abruptly: its server must not be left behind.
if (windows) execFileSync("taskkill", ["/F", "/IM", "firefly.exe"]);
else execFileSync("pkill", ["-9", "-x", "firefly"]);
await until("the server to stop with the app", gone, 15);
say("left nothing running");
if (windows) {
  execFileSync(path.join(path.dirname(program), "uninstall.exe"), ["/S"]);
  await until("the app to be removed", () => !fs.existsSync(program), 30);
  if (!fs.existsSync(path.join(os.homedir(), ".firefly"))) throw new Error("Uninstalling removed the memories.");
  say("uninstalled, memories kept");
}
updates.close();
process.exit(0);
