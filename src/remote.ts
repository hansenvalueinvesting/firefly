import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Remote memory access: one firefly reached from outside this computer, by a
 * link Tailscale makes (Tailscale Funnel). The link ends in a long secret, and
 * the secret is the key: whoever has the link can use that firefly's memory.
 * Nothing else on this computer is reachable through it.
 */

/** Run a tailscale command; `out` is everything it printed. */
export type Tailscale = (args: string[]) => Promise<{ ok: boolean; out: string }>;

/** What the map shows about one firefly's remote access. */
export interface RemoteInfo {
  on: boolean;
  /** The address for agents elsewhere, when it is on and the link is up. */
  url?: string;
  /** Why it cannot be turned on, or why the link is not up. */
  problem?: string;
  /** A page to open to fix the problem, when Tailscale names one. */
  fix?: string;
}

const WAIT_MS = 20_000;
const PLACES = [
  "tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
];

const runner =
  (program: string): Tailscale =>
  (args) =>
    new Promise((resolve) => {
      // A tailscale command that needs an answer waits for it: stop it and keep what it said.
      // On a Mac the command is the Tailscale app itself, which only acts as a command when told to
      // or when started from a shell. firefly is often started by the system, not from a shell.
      const env = { ...process.env, TAILSCALE_BE_CLI: "1" };
      execFile(program, args, { timeout: WAIT_MS, windowsHide: true, env }, (err, stdout, stderr) => {
        resolve({ ok: !err, out: `${stdout}${stderr}`.trim() });
      });
    });

/** Tailscale's command on this computer, or null when Tailscale is not installed. */
export async function findTailscale(): Promise<Tailscale | null> {
  for (const place of PLACES) {
    const run = runner(place);
    if ((await run(["version"])).ok) return run;
  }
  return null;
}

export const NO_TAILSCALE = "Remote access needs Tailscale. Install it on this computer and sign in, then try again.";
export const NOT_RUNNING = "Tailscale is installed but not connected. Open Tailscale and sign in, then try again.";

/** This computer's public name in Tailscale, such as "my-mac.example.ts.net". */
export async function tailnetName(run: Tailscale): Promise<{ name: string } | { problem: string }> {
  const status = await run(["status", "--json"]);
  try {
    const parsed = JSON.parse(status.out) as { BackendState?: string; Self?: { DNSName?: string } };
    const name = (parsed.Self?.DNSName ?? "").replace(/\.$/, "");
    if (parsed.BackendState !== "Running" || !name) return { problem: NOT_RUNNING };
    return { name };
  } catch {
    return { problem: NOT_RUNNING };
  }
}

/** The path a firefly's link ends in. */
export const mountOf = (secret: string) => `/firefly/${secret}`;

/** Make the link: requests to the mount go to firefly's remote door on this computer. */
export async function openLink(run: Tailscale, secret: string, port: number): Promise<{ problem: string; fix?: string } | null> {
  const made = await run(["funnel", "--bg", "--yes", "--https=443", `--set-path=${mountOf(secret)}`, `http://127.0.0.1:${port}/${secret}`]);
  if (made.ok) return null;
  const fix = made.out.match(/https:\/\/\S+/)?.[0];
  if (/not enabled/i.test(made.out)) {
    return {
      problem: "Tailscale Funnel is not turned on for your Tailscale account. Turn it on at this page, then try again.",
      ...(fix ? { fix } : {}),
    };
  }
  const said = made.out.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 3).join(" ");
  return { problem: `Tailscale could not make the link${said ? `: ${said}` : "."}`, ...(fix ? { fix } : {}) };
}

/** Take the link down. */
export async function closeLink(run: Tailscale, secret: string): Promise<void> {
  await run(["funnel", "--yes", "--https=443", `--set-path=${mountOf(secret)}`, "off"]);
}

const file = (home: string) => path.join(home, "remote.json");

/** The secret of a firefly whose remote access is on, kept in its own folder. */
export function readSecret(home: string): string | null {
  try {
    const secret = (JSON.parse(fs.readFileSync(file(home), "utf8")) as { secret?: unknown }).secret;
    return typeof secret === "string" && /^[A-Za-z0-9_-]{32,}$/.test(secret) ? secret : null;
  } catch {
    return null;
  }
}

/** A new secret: turning remote access off and on again makes a new link. */
export const makeSecret = () => randomBytes(24).toString("base64url");

export function saveSecret(home: string, secret: string): void {
  fs.writeFileSync(file(home), `${JSON.stringify({ secret }, null, 2)}\n`, { mode: 0o600 });
}

export function forgetSecret(home: string): void {
  fs.rmSync(file(home), { force: true });
}
