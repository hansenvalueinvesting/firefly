#!/usr/bin/env node
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { claudeCommand, installSkill } from "./connect.js";
import { initMemory, resolveHome } from "./memory.js";
import { DEFAULT_PORT, startServer } from "./server.js";

const HELP = `Firefly — Lighting the path onwards
A memory any AI agent can plug into, with a live map of what it loads.

Usage:
  firefly                 Start Firefly and open the map (same as "firefly serve")
  firefly serve           Start Firefly and open the map
  firefly init            Create Firefly's folder and starter memory without starting
                          (optional: starting Firefly does this too)

Options:
  --dir <path>    Where Firefly keeps its folder (default: ~/.firefly)
  --port <n>      Port to run on (default: 7077)
  --no-open       Do not open the map in the browser when starting
  -h, --help      Show this help

Then connect your agent from the Connect button on the map.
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
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (err) {
    console.error(`${(err as Error).message}\n\n${HELP}`);
    return 1;
  }

  if (parsed.values.help) {
    console.log(HELP);
    return 0;
  }
  // With no command, Firefly just starts.
  const command = parsed.positionals[0] ?? "serve";

  if (command === "init") return runInit(resolveHome(parsed.values.dir));

  if (command === "serve") {
    const port = parsed.values.port === undefined ? DEFAULT_PORT : Number(parsed.values.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      console.error(`Not a valid port: ${parsed.values.port}`);
      return 1;
    }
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
    server = await startServer({ home, port });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      console.error(
        `Port ${port} is already in use. Firefly may already be running; otherwise try: firefly serve --port ${port + 1}`,
      );
      return 1;
    }
    throw err;
  }

  console.log("Firefly — Lighting the path onwards\n");
  console.log(`  Memory folder:  ${home}`);
  console.log(`  Open Firefly:   ${server.url}`);
  console.log(`  MCP endpoint:   ${server.mcpUrl}\n`);
  console.log("Connect your agent: click Connect on the map.");
  console.log(`  Claude Code by hand:  ${claudeCommand(server.mcpUrl)}`);
  console.log(`  Any other agent:      add an HTTP MCP server at ${server.mcpUrl}\n`);
  console.log("Press Ctrl+C to stop.\n");
  if (open) openBrowser(server.url);

  // Show activity as it happens.
  server.sessions.on("event", (event) => {
    const time = new Date(event.ts).toLocaleTimeString();
    const who = event.session ? event.session.slice(0, 8) : "outside ";
    let detail = event.path ?? "";
    if (event.type === "session-start") detail = `${event.client ?? "an agent"} connected`;
    if (event.type === "enlighten" && event.from) detail += `   (from ${event.from})`;
    if (event.type === "write") detail += event.created ? "   (new)" : "   (updated)";
    if (event.type === "link") detail += ` → ${event.to}`;
    if (event.type === "external-edit") detail += `   (${event.change} outside Firefly)`;
    console.log(`  ${time}  ${who}  ${event.type.padEnd(13)}  ${detail}`);
  });

  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  await server.close();
  return 0;
}

function runInit(home: string): number {
  const result = initMemory(home);
  console.log(`Firefly folder: ${result.home}`);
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
