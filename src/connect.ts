import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { packageRoot } from "./memory.js";

/**
 * Connecting an agent to firefly. The steps are the same for every agent:
 * add an HTTP MCP server at firefly's address.
 */

export interface ConnectInfo {
  mcpUrl: string;
  /** The config block most MCP agents accept. */
  json: string;
}

export function connectInfo(mcpUrl: string): ConnectInfo {
  return {
    mcpUrl,
    json: JSON.stringify({ mcpServers: { firefly: { type: "http", url: mcpUrl } } }, null, 2),
  };
}

/** Install the /firefly skill for Claude Code, if Claude Code is on this machine. */
export function installSkill(): string | null {
  const claudeDir = path.join(os.homedir(), ".claude");
  if (!fs.existsSync(claudeDir)) return null;
  const target = path.join(claudeDir, "skills", "firefly", "SKILL.md");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(packageRoot(), "src", "skill", "SKILL.md"), target);
  return target;
}
