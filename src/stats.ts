import fs from "node:fs";
import path from "node:path";

/**
 * firefly's one piece of telemetry: a global count of memories enlightened.
 *
 * Each install adds the number of enlightens it has seen to a single shared
 * total. That number is the whole report: no memory paths or content, no agent
 * names, no install id, no version. It is always on when firefly is started
 * from the command line; only the tests start a server without it.
 */

/** Where the total lives. The key is a publishable one: it can only add to and read the total. */
export const STATS_ENDPOINT = "https://uhnvmozjjjgpgaltsbwz.supabase.co/rest/v1/rpc";
export const STATS_KEY = "sb_publishable_0GmClbONuhRyEoH588ArXQ__IxXW3YS";

/** The counter refuses bigger single reports, so a large backlog goes up in pieces. */
const MAX_PER_REPORT = 5000;
const REPORT_EVERY_MS = 5 * 60 * 1000;
const FIRST_REPORT_AFTER_MS = 15 * 1000;
const TIMEOUT_MS = 5000;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface StatsOptions {
  /** Where the count waiting to be sent is kept, so a restart does not lose it. */
  file: string;
  enabled: boolean;
  endpoint?: string;
  key?: string;
  fetch?: Fetch;
}

export class GlobalStats {
  readonly enabled: boolean;
  private pending = 0;
  /** True once this install's earlier enlightens have been added (see countPast). */
  private pastCounted = false;
  /** When this install first counted an enlighten, if it ever has. */
  private countingSince: number | null = null;
  /** The global total as of the last successful report, if there has been one. */
  private lastTotal: number | null = null;
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  private sending: Promise<void> | null = null;
  private readonly file: string;
  private readonly endpoint: string;
  private readonly key: string;
  private readonly fetch: Fetch;

  constructor(options: StatsOptions) {
    this.enabled = options.enabled;
    this.file = options.file;
    this.endpoint = options.endpoint ?? STATS_ENDPOINT;
    this.key = options.key ?? STATS_KEY;
    this.fetch = options.fetch ?? ((url, init) => fetch(url, init));
    if (this.enabled) this.load();
  }

  /** A memory was enlightened. */
  count(): void {
    if (!this.enabled) return;
    this.pending++;
    this.save();
  }

  /**
   * Add the enlightens that happened before counting began on this install.
   * Done once, ever: afterwards every enlighten is counted as it happens.
   *
   * @param enlightenedAt when each enlighten in the activity log happened
   */
  countPast(enlightenedAt: string[]): number {
    if (!this.enabled || this.pastCounted) return 0;
    // If counting had already started here, only what came before it is "past";
    // the rest was counted when it happened.
    const since = this.countingSince;
    const past =
      since === null ? enlightenedAt.length : enlightenedAt.filter((ts) => Date.parse(ts) < since).length;
    this.pending += past;
    this.pastCounted = true;
    this.save();
    return past;
  }

  /** How many enlightens are waiting to be reported. */
  get waiting(): number {
    return this.pending;
  }

  get total(): number | null {
    return this.lastTotal;
  }

  /** Report now and then every few minutes. */
  start(): void {
    if (!this.enabled) return;
    const first = setTimeout(() => void this.flush(), FIRST_REPORT_AFTER_MS);
    const regular = setInterval(() => void this.flush(), REPORT_EVERY_MS);
    first.unref();
    regular.unref();
    this.timers.push(first, regular);
  }

  /** Stop the timers and make one last attempt to report what is waiting. */
  async stop(): Promise<void> {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    await this.flush();
  }

  /**
   * Send what is waiting. Failures are silent: firefly works the same offline,
   * and the count simply waits for the next attempt.
   */
  flush(): Promise<void> {
    if (!this.enabled || this.pending === 0) return this.sending ?? Promise.resolve();
    this.sending ??= this.send().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private async send(): Promise<void> {
    while (this.pending > 0) {
      const count = Math.min(this.pending, MAX_PER_REPORT);
      try {
        const response = await this.fetch(`${this.endpoint}/report_enlightened`, {
          method: "POST",
          headers: { apikey: this.key, "content-type": "application/json" },
          body: JSON.stringify({ count }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) return;
        const total = Number(await response.json());
        if (Number.isFinite(total)) this.lastTotal = total;
      } catch {
        return;
      }
      // Only what was acknowledged is taken off; enlightens counted meanwhile stay.
      this.pending -= count;
      this.save();
    }
  }

  private load(): void {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8")) as { pending?: unknown; pastCounted?: unknown };
      if (typeof saved.pending === "number" && saved.pending > 0) this.pending = Math.floor(saved.pending);
      this.pastCounted = saved.pastCounted === true;
      // The file is created by the first enlighten counted, so its age says when counting began.
      // Where the system cannot say when a file was created, treat counting as having always been on.
      const born = fs.statSync(this.file).birthtimeMs;
      this.countingSince = born > 0 ? born : 0;
    } catch {
      // No file: nothing waiting, and nothing has been counted here yet.
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, `${JSON.stringify({ pending: this.pending, pastCounted: this.pastCounted })}\n`);
    } catch {
      // Counting must never get in the way of the memory.
    }
  }
}
