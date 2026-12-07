#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { installSkill } from "./connect.js";
import { createFolder, formatEvent, logHeader } from "./logline.js";
import {
  DEFAULT_KEEPS_NAME,
  DEFAULT_STAYS,
  FireflyNameError,
  MAIN,
  fireflyHome,
  fireflyName,
  initMemory,
  listFireflies,
  packageRoot,
  renameFirefly,
  resolveHome,
  trashFirefly,
} from "./memory.js";
import { DEFAULT_PORT, packageVersion, startServer } from "./server.js";

// How firefly was installed decides the commands it shows:
// - cloned with git: "npm start -- …", updated with "npm run update";
// - installed into one folder with "npm i firefly-memory" (it sits in that folder's
//   node_modules, next to its package.json): "npx firefly …", "npm update firefly-memory";
// - installed with "npm install -g firefly-memory": "firefly …", "npm update -g firefly-memory".
const root = packageRoot();
const fromGit = fs.existsSync(path.join(root, ".git"));
const inFolder =
  !fromGit &&
  path.basename(path.dirname(root)) === "node_modules" &&
  fs.existsSync(path.join(root, "..", "..", "package.json"));
const command = fromGit ? "npm start --" : inFolder ? "npx firefly" : "firefly";
const run = (args = ""): string => (fromGit && !args ? "npm start" : `${command}${args ? ` ${args}` : ""}`);
const UPDATE = fromGit
  ? 'run "npm run update" in its folder'
  : inFolder
    ? 'run "npm update firefly-memory" in the folder it was installed in'
    : 'run "npm update -g firefly-memory"';

const HELP = `firefly — lighting the path onwards
A memory any AI agent can plug into, with a live map of what it loads.

Usage:
  firefly                 Start firefly and open the map (same as "firefly serve")
  firefly serve           Start firefly and open the map
  firefly add <name>      Add another firefly: a separate memory with its own address.
                          Works while firefly is running, and when it is not
  firefly rename <name> <new name>
                          Rename a firefly. Its address changes with its name, so
                          reconnect its agents. The default one cannot be renamed
  firefly delete <name>   Delete a firefly and everything in it. Its folder goes to the
                          trash. The default one, "firefly", cannot be deleted
  firefly list            List the fireflies on this device and their addresses
  firefly init            Create firefly's folder and starter memory without starting
                          (optional: starting firefly does this too)

Options:
  --dir <path>    Where firefly keeps its folder (default: ~/.firefly)
  --port <n>      Port to run on (default: 7077)
  --no-open       Do not open the map in the browser when starting
  -v, --version   Show which version of firefly this is
  -h, --help      Show this help

Every install starts with one firefly, named "firefly", at /mcp/firefly. Add more
with "firefly add <name>" or from the button at the top right of the map. Each is
a separate memory at its own address, /mcp/<name>. Delete one the same two ways.

To update firefly to the latest version, ${UPDATE}.
Your memories are kept separately and are not touched by an update.
`;

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        dir: { type: "string" },
        port: { type: "string" },
        "no-open": { type: "boolean" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (err) {
    console.error(`${(err as Error).message}\n\n${HELP}`);
    return 1;
  }

  if (parsed.values.version) {
    console.log(`firefly ${packageVersion()}`);
    return 0;
  }
  if (parsed.values.help) {
    console.log(HELP);
    return 0;
  }
  // With no command, firefly just starts.
  const command = parsed.positionals[0] ?? "serve";

  if (command === "init") return runInit(resolveHome(parsed.values.dir));

  const port = parsed.values.port === undefined ? DEFAULT_PORT : Number(parsed.values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`Not a valid port: ${parsed.values.port}`);
    return 1;
  }
  if (command === "add") return runAdd(resolveHome(parsed.values.dir), port, parsed.positionals[1]);
  if (command === "delete" || command === "remove") {
    return runDelete(resolveHome(parsed.values.dir), port, parsed.positionals[1]);
  }
  if (command === "rename") {
    return runRename(resolveHome(parsed.values.dir), port, parsed.positionals[1], parsed.positionals[2]);
  }
  if (command === "list") return runList(resolveHome(parsed.values.dir), port);

  if (command === "serve") {
    return runServe(resolveHome(parsed.values.dir), port, !parsed.values["no-open"]);
  }

  console.error(`Unknown command: ${command}\n\n${HELP}`);
  return 1;
}

/** Open the map in the user's default browser. Failing to is never fatal. */
function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    spawn(command as string, args as string[], { stdio: "ignore", detached: true })
      .on("error", () => {})
      .unref();
  } catch {
    // The URL is printed in the terminal either way.
  }
}

async function runServe(home: string, port: number, open: boolean): Promise<number> {
  let server;
  try {
    server = await startServer({ home, port, stats: { enabled: true }, semantic: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      console.error(
        `Port ${port} is already in use. firefly may already be running; otherwise try: firefly serve --port ${port + 1}`,
      );
      // Leave at once. The memory folder is already being watched by now, and a
      // process left running would report every change the real firefly makes as
      // an edit from outside.
      process.exit(1);
    }
    throw err;
  }

  console.log(`firefly ${packageVersion()} — lighting the path onwards\n`);
  console.log(`  Memory folder:  ${home}`);
  console.log(`  Open firefly:   ${server.url}`);
  console.log(`  MCP endpoint:   ${server.mcpUrl}\n`);
  const others = server.fireflies().filter((f) => f.name !== MAIN);
  if (others.length) {
    console.log("Other fireflies here, each a separate memory with its own address:");
    const width = Math.max(...others.map((f) => f.name.length));
    for (const f of others) console.log(`  ${f.name.padEnd(width)}  ${f.mcpUrl}`);
    console.log("");
  }
  console.log(`Add another firefly: ${run("add <name>")}  (or the button at the top right of the map)\n`);
  console.log(`Connect your agent: add an HTTP MCP server at ${server.mcpUrl}`);
  console.log("(the button at the top right of the map has a config block to copy)\n");
  console.log(
    "The one thing firefly sends: how many memories were enlightened, added to a global\ncount. No content, names or paths.\n",
  );
  console.log("Press Ctrl+C to stop.\n");
  if (open) openBrowser(server.url);

  // The terminal is the activity log too: every session, as it happens.
  const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
  console.log(`${logHeader(color)}\n`);
  server.onFireflies((change, name, by, to) => {
    const line =
      change === "renamed"
        ? `  ~ firefly "${name}" renamed to "${to}" by ${by}`
        : `  ${change === "added" ? "+" : "−"} firefly "${name}" ${change} by ${by}`;
    console.log(color ? `\x1b[1m${line}\x1b[0m` : line);
  });
  const keep = createFolder();
  server.onEvent((event, firefly, agent) => {
    if (!keep(event, firefly)) return;
    console.log(formatEvent(event, agent, color, firefly === MAIN ? undefined : firefly));
  });

  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  await server.close();
  return 0;
}

/**
 * Add a firefly from the terminal. If firefly is running, it is asked to start
 * serving the new one straight away; if not, the folder is made and firefly
 * serves it the next time it starts.
 */
async function runAdd(home: string, port: number, asked: string | undefined): Promise<number> {
  if (!asked) {
    console.error(`Give the new firefly a name, for example: ${run("add research")}`);
    return 1;
  }
  let name: string;
  try {
    name = fireflyName(asked);
  } catch (err) {
    console.error(err instanceof FireflyNameError ? err.message : String(err));
    return 1;
  }
  const address = `http://localhost:${port}/mcp/${name}`;

  // A firefly that is running owns its folder: ask it, so it serves the new one at once.
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/fireflies`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
      signal: AbortSignal.timeout(3000),
    });
    const body = (await res.json().catch(() => null)) as { name?: string; mcpUrl?: string; error?: string } | null;
    if (res.status === 201 && body?.mcpUrl) {
      console.log(`Added "${name}". It is ready now.\n`);
      console.log(`  MCP endpoint:  ${body.mcpUrl}`);
      console.log(`  Its map:       http://localhost:${port}/?firefly=${name}`);
      return 0;
    }
    if (res.status === 409) {
      console.error(`There is already a firefly named "${name}": ${address}`);
      return 1;
    }
    if (res.status === 400 && body?.error) {
      console.error(body.error);
      return 1;
    }
    // Something else is answering on this port. Fall through and make the folder.
  } catch {
    // firefly is not running. Make the folder; it is served from the next start.
  }

  if (listFireflies(home).includes(name)) {
    console.error(`There is already a firefly named "${name}": ${address}`);
    return 1;
  }
  initMemory(home);
  initMemory(fireflyHome(home, name));
  console.log(`Added "${name}". firefly is not running, so it will be ready when you start it: ${run()}\n`);
  console.log(`  MCP endpoint:  ${address}`);
  return 0;
}

/**
 * Delete a firefly from the terminal. A running firefly is asked to do it, so
 * it stops serving that one first; otherwise the folder is moved to the trash here.
 */
async function runDelete(home: string, port: number, asked: string | undefined): Promise<number> {
  if (!asked) {
    console.error(`Say which firefly to delete, for example: ${run("delete research")}`);
    return 1;
  }
  let name: string;
  try {
    name = fireflyName(asked);
  } catch (err) {
    console.error(err instanceof FireflyNameError ? err.message : String(err));
    return 1;
  }
  if (name === MAIN) {
    console.error(DEFAULT_STAYS);
    return 1;
  }
  const done = (trashedTo: string) => {
    console.log(`Deleted "${name}". Its folder is in the trash, in case it was a mistake:\n\n  ${trashedTo}`);
    return 0;
  };

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/fireflies/${name}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(5000),
    });
    const body = (await res.json().catch(() => null)) as { name?: string; trashedTo?: string; error?: string } | null;
    if (res.ok && body?.trashedTo) return done(body.trashedTo);
    // A firefly answered and said no: it has the last word on what it is serving.
    if (body?.error && (res.status === 400 || res.status === 404)) {
      console.error(body.error);
      return 1;
    }
    // Something is running here that does not know how to delete a firefly: most
    // likely a firefly started before an update. Moving the folder from under it
    // would leave it serving a memory that is gone.
    console.error(
      `Something on port ${port} answered but could not delete "${name}". If firefly was running before an update, ` +
        `restart it (Ctrl+C, then ${run()}) and try again.`,
    );
    return 1;
  } catch {
    // firefly is not running: move the folder here.
  }

  try {
    return done(trashFirefly(home, name));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

/** Rename a firefly from the terminal: through a running firefly if there is one, otherwise on disk. */
async function runRename(
  home: string,
  port: number,
  asked: string | undefined,
  wanted: string | undefined,
): Promise<number> {
  if (!asked || !wanted) {
    console.error(`Give the firefly's name and its new name, for example: ${run("rename research papers")}`);
    return 1;
  }
  let old: string;
  let name: string;
  try {
    old = fireflyName(asked);
    name = fireflyName(wanted);
  } catch (err) {
    console.error(err instanceof FireflyNameError ? err.message : String(err));
    return 1;
  }
  if (old === MAIN) {
    console.error(DEFAULT_KEEPS_NAME);
    return 1;
  }
  const done = () => {
    console.log(`Renamed "${old}" to "${name}". Its address has changed, so reconnect its agents:\n`);
    console.log(`  MCP endpoint:  http://localhost:${port}/mcp/${name}`);
    return 0;
  };

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/fireflies/${old}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
      signal: AbortSignal.timeout(5000),
    });
    const body = (await res.json().catch(() => null)) as { name?: string; error?: string } | null;
    if (res.ok && body?.name) return done();
    if (body?.error && [400, 404, 409].includes(res.status)) {
      console.error(body.error);
      return 1;
    }
    console.error(
      `Something on port ${port} answered but could not rename "${old}". If firefly was running before an update, ` +
        `restart it (Ctrl+C, then ${run()}) and try again.`,
    );
    return 1;
  } catch {
    // firefly is not running: move the folder here.
  }

  try {
    renameFirefly(home, old, name);
    return done();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

function runList(home: string, port: number): number {
  const names = listFireflies(home);
  const width = Math.max(...names.map((n) => n.length));
  console.log(`fireflies in ${home}:\n`);
  for (const name of names) console.log(`  ${name.padEnd(width)}  http://localhost:${port}/mcp/${name}`);
  console.log(`\nAdd another: ${run("add <name>")}     Delete one: ${run("delete <name>")}`);
  return 0;
}

function runInit(home: string): number {
  const result = initMemory(home);
  console.log(`firefly folder: ${result.home}`);
  console.log(`Memory:         ${result.memory}`);
  for (const file of result.created) console.log(`  created  ${file}`);
  for (const file of result.kept) console.log(`  kept     ${file} (already there)`);

  const skill = installSkill();
  console.log(
    skill
      ? `Claude Code skill installed: ${skill}`
      : "Claude Code not found, so the skill was not installed. Other agents get the same instructions when they connect.",
  );
  console.log("\nNext: firefly serve");
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  },
);
