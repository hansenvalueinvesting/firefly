import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { packageRoot } from "./memory.js";

/**
 * `npm run update` against a throwaway "published" repository and a user's
 * clone of it. Installing is skipped (--no-install); everything else is real.
 */
let work: string;
let published: string;
let installed: string;

const identity = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...identity }, stdio: ["ignore", "pipe", "pipe"] });

const release = (version: string, extra?: () => void) => {
  fs.writeFileSync(path.join(published, "package.json"), JSON.stringify({ name: "firefly-memory", version }, null, 2));
  extra?.();
  git(published, "add", "-A");
  git(published, "commit", "-q", "-m", `Release ${version}`);
};

const update = () => {
  const result = spawnSync("node", ["scripts/update.mjs", "--no-install"], { cwd: installed, encoding: "utf8" });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
};
const installedVersion = () => JSON.parse(fs.readFileSync(path.join(installed, "package.json"), "utf8")).version;

beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-update-"));
  published = path.join(work, "published");
  installed = path.join(work, "installed");
  fs.mkdirSync(path.join(published, "scripts"), { recursive: true });
  fs.copyFileSync(path.join(packageRoot(), "scripts", "update.mjs"), path.join(published, "scripts", "update.mjs"));
  fs.writeFileSync(path.join(published, "package-lock.json"), "{}\n");
  fs.writeFileSync(path.join(published, "notes.txt"), "one\n");
  git(published, "init", "-q", "-b", "main");
  release("0.1.0");
  git(work, "clone", "-q", published, installed);
});
afterEach(() => fs.rmSync(work, { recursive: true, force: true }));

describe("npm run update", () => {
  it("says so when there is nothing newer", () => {
    const result = update();
    expect(result.code).toBe(0);
    expect(result.out).toContain("already up to date (version 0.1.0)");
  });

  it("moves to the newest version and says to restart", () => {
    release("0.2.0");
    const result = update();
    expect(result.code).toBe(0);
    expect(result.out).toContain("firefly was updated: 0.1.0 → 0.2.0.");
    expect(result.out).toContain("Your memories were not touched.");
    expect(result.out).toContain("restart firefly");
    expect(installedVersion()).toBe("0.2.0");
    expect(update().out).toContain("already up to date (version 0.2.0)");
  });

  it("never touches the memory folder, which lives outside firefly's code", () => {
    const memory = path.join(work, "home", ".firefly", "memory");
    fs.mkdirSync(memory, { recursive: true });
    fs.writeFileSync(path.join(memory, "CORE.md"), "# Core\n\n- A fact worth keeping\n");
    release("0.2.0");
    expect(update().code).toBe(0);
    expect(fs.readFileSync(path.join(memory, "CORE.md"), "utf8")).toBe("# Core\n\n- A fact worth keeping\n");
  });

  it("is not blocked by a package-lock.json that npm rewrote", () => {
    fs.writeFileSync(path.join(installed, "package-lock.json"), '{ "rewritten": true }\n');
    release("0.2.0");
    expect(update().code).toBe(0);
    expect(installedVersion()).toBe("0.2.0");
  });

  it("refuses, and changes nothing, when firefly's own files were edited locally", () => {
    fs.writeFileSync(path.join(installed, "notes.txt"), "my own change\n");
    release("0.2.0");
    const result = update();
    expect(result.code).toBe(1);
    expect(result.out).toContain("notes.txt");
    expect(result.out).toContain("Nothing was updated");
    expect(installedVersion()).toBe("0.1.0");
    expect(fs.readFileSync(path.join(installed, "notes.txt"), "utf8")).toBe("my own change\n");
  });

  it("explains itself when the copy was not installed with git", () => {
    fs.rmSync(path.join(installed, ".git"), { recursive: true, force: true });
    const result = update();
    expect(result.code).toBe(1);
    expect(result.out).toContain("was not installed with git");
  });
});
