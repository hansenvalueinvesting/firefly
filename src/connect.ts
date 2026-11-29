import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { packageRoot } from "./memory.js";

/**
 * Connecting an agent to Firefly. Any MCP agent only needs the endpoint URL;
 * Claude Code can also be wired up for the user in one step.
 */

/** Install the /firefly skill for Claude Code, if Claude Code is on this machine. */
export function installSkill(): string | null {
  const claudeDir = path.join(os.homedir(), ".claude");
  if (!fs.existsSync(claudeDir)) return null;
  const target = path.join(claudeDir, "skills", "firefly", "SKILL.md");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(packageRoot(), "src", "skill", "SKILL.md"), target);
  return target;
}

/** Find the `claude` command, including where an app without a shell PATH would miss it. */
export function findClaude(): string | null {
  const name = process.platform === "win32" ? "claude.cmd" : "claude";
  const folders = [
    ...(process.env.PATH ?? "").split(path.delimiter),
    path.join(os.homedir(), ".local", "bin"),
    path.join(os.homedir(), ".claude", "local"),
    "/usr/local/bin",
    "/opt/homebrew/bin",
  ];
  for (const folder of folders) {
    if (!folder) continue;
    const candidate = path.join(folder, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

export const claudeCommand = (mcpUrl: string) =>
  `claude mcp add --scope user --transport http firefly ${mcpUrl}`;

export interface ConnectInfo {
  mcpUrl: string;
  claudeCode: { found: boolean; command: string };
  /** The config block most other MCP agents accept. */
  json: string;
}

export function connectInfo(mcpUrl: string): ConnectInfo {
  return {
    mcpUrl,
    claudeCode: { found: findClaude() !== null, command: claudeCommand(mcpUrl) },
    json: JSON.stringify({ mcpServers: { firefly: { type: "http", url: mcpUrl } } }, null, 2),
  };
}

export interface ConnectResult {
  ok: boolean;
  message: string;
}

const run = (file: string, args: string[]) =>
  new Promise<{ code: number; output: string }>((resolve) => {
    execFile(file, args, { timeout: 20_000 }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      resolve({ code, output: `${stdout}\n${stderr}`.trim() });
    });
  });

/** Register Firefly with Claude Code for every project, and install the skill. */
export async function connectClaudeCode(mcpUrl: string): Promise<ConnectResult> {
  const claude = findClaude();
  if (!claude) {
    return { ok: false, message: "Claude Code was not found on this computer. Use the address below instead." };
  }
  const args = ["mcp", "add", "--scope", "user", "--transport", "http", "firefly", mcpUrl];
  let result = await run(claude, args);

  if (result.code !== 0 && /already exists/i.test(result.output)) {
    // Registered before, perhaps at another address: replace it so it points here.
    await run(claude, ["mcp", "remove", "--scope", "user", "firefly"]);
    result = await run(claude, args);
  }
  if (result.code !== 0) {
    return { ok: false, message: result.output || "Claude Code could not add Firefly." };
  }
  installSkill();
  return { ok: true, message: "Connected. Start a new Claude Code session to use Firefly." };
}
