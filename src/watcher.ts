import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";

/**
 * Watches the memory folder for changes that did not come through a tool, so
 * a direct edit is never silent.
 *
 * Firefly tells the watcher what it wrote itself (`markOwn`). A change whose
 * content matches what Firefly last wrote is its own; anything else is an
 * outside edit.
 */
export class MemoryWatcher {
  private watcher: FSWatcher | undefined;
  private readonly own = new Map<string, string>();

  constructor(
    private readonly root: string,
    private readonly onExternalEdit: (rel: string, change: "add" | "change" | "remove") => void,
  ) {}

  /** Record files Firefly just wrote, so their change events are not reported. */
  markOwn(paths: string[]): void {
    for (const rel of paths) {
      const digest = this.digest(rel);
      if (digest) this.own.set(rel, digest);
    }
  }

  async start(): Promise<void> {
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
      this.own.delete(rel);
      this.onExternalEdit(rel, "remove"); // Tools never delete, so this is always outside.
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
