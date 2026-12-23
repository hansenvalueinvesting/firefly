import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import { listFiles } from "./memory.js";

/**
 * Watches the memory folder for changes that did not come through a tool, so
 * a direct edit is never silent.
 *
 * firefly tells the watcher what it wrote itself (`markOwn`). A change whose
 * content matches what firefly last wrote is its own; anything else is an
 * outside edit.
 */
export class MemoryWatcher {
  private watcher: FSWatcher | undefined;
  private readonly own = new Map<string, string>();
  private readonly removing = new Set<string>();

  constructor(
    private readonly root: string,
    private readonly onExternalEdit: (rel: string, change: "add" | "change" | "remove") => void,
  ) {}

  /** Record files firefly just wrote, so their change events are not reported. */
  markOwn(paths: string[]): void {
    for (const rel of paths) {
      const digest = this.digest(rel);
      if (!digest) continue;
      this.own.set(rel, digest);
      this.removing.delete(rel); // it is back, so a later disappearance is not the one expected
    }
  }

  /** Record a file firefly is about to delete, so its disappearance is not reported. */
  expectRemoval(rel: string): void {
    this.removing.add(rel);
    this.own.delete(rel);
  }

  /** The delete did not happen after all. */
  cancelRemoval(rel: string): void {
    this.removing.delete(rel);
    // The file is still there and still firefly's: a notification about it that
    // arrives late must not be read as an outside edit.
    this.markOwn([rel]);
  }

  async start(): Promise<void> {
    // Take stock of what is already there, so a late notification about a file
    // that existed before firefly started is not mistaken for a new edit.
    this.markOwn(listFiles(this.root));
    const watcher = chokidar.watch(this.root, {
      ignoreInitial: true,
      // Skip hidden entries (but not the root itself, wherever it lives).
      ignored: (p) => p !== this.root && path.basename(p).startsWith("."),
      awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 20 },
    });
    this.watcher = watcher;

    const changed = (kind: "add" | "change") => (abs: string) => {
      const rel = this.rel(abs);
      if (!rel) return;
      const digest = this.digest(rel);
      if (digest === undefined || this.own.get(rel) === digest) return;
      // Remember it, so one outside edit is reported once.
      this.own.set(rel, digest);
      this.onExternalEdit(rel, kind);
    };
    watcher.on("add", changed("add"));
    watcher.on("change", changed("change"));
    watcher.on("unlink", (abs) => {
      const rel = this.rel(abs);
      if (!rel) return;
      // Word of a delete can come after firefly has put the file back, as when a rewind follows it at once.
      const digest = this.digest(rel);
      if (digest !== undefined && this.own.get(rel) === digest) return;
      this.own.delete(rel);
      if (this.removing.delete(rel)) return; // firefly's own delete
      this.onExternalEdit(rel, "remove");
    });

    await new Promise<void>((resolve) => watcher.once("ready", () => resolve()));
  }

  async stop(): Promise<void> {
    await this.watcher?.close();
    this.watcher = undefined;
  }

  private rel(abs: string): string | undefined {
    const rel = path.relative(this.root, abs).split(path.sep).join("/");
    return rel.endsWith(".md") && !rel.startsWith("..") ? rel : undefined;
  }

  private digest(rel: string): string | undefined {
    try {
      const content = fs.readFileSync(path.join(this.root, ...rel.split("/")));
      return createHash("sha1").update(content).digest("hex");
    } catch {
      return undefined;
    }
  }
}
