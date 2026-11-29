import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { buildGraph, type Graph } from "./graph.js";
import { INDEX } from "./memory.js";

/**
 * Everything that happens to the memory is one event. Events are appended to
 * <home>/state/events.jsonl, so the activity log survives restarts, and each
 * session's lit nodes and trail are rebuilt from them.
 */
export type EventType = "session-start" | "enlighten" | "write" | "link" | "external-edit";

export interface FireflyEvent {
  ts: string;
  /** The agent session, or null for something that happened outside any session. */
  session: string | null;
  type: EventType;
  /** The memory file the event is about. */
  path?: string;
  /** enlighten: where the agent came from (the lit trail edge runs from → path). */
  from?: string;
  /** link: the memory that `path` now points to. */
  to?: string;
  /** write: true when the file was new. */
  created?: boolean;
  /** write: INDEX.md files Firefly updated alongside the file. */
  indexes?: string[];
  /** external-edit: what happened to the file. */
  change?: "add" | "change" | "remove";
  /** session-start: the agent's name, as it introduced itself. */
  client?: string;
}

export interface TrailEdge {
  from: string;
  to: string;
}

export interface SessionSummary {
  id: string;
  client: string | null;
  startedAt: string;
  lastActiveAt: string;
  events: number;
}

export interface SessionState extends SessionSummary {
  /** Lit nodes, oldest first. A node enlightened again moves to the end. */
  lit: string[];
  /** The most recent enlighten: the node that pulses. */
  latest: string | null;
  /** Lit edges, in the order the agent travelled them. */
  trail: TrailEdge[];
}

interface Session {
  id: string;
  client: string | null;
  startedAt: string;
  lastActiveAt: string;
  events: number;
  /** path → when it was last lit (a counter, larger is more recent) */
  lit: Map<string, number>;
  trail: TrailEdge[];
  latest: string | null;
  clock: number;
}

/**
 * Where did the agent come from? The most recently lit node that either
 * contains the target (its folder's INDEX) or links to it. With nothing lit
 * that leads there, the path starts at the root INDEX.md.
 */
export function inferFrom(
  lit: ReadonlyMap<string, number>,
  target: string,
  graph: Graph,
): string | undefined {
  if (target === INDEX) return undefined;
  let best: string | undefined;
  let bestSeen = -1;
  for (const edge of graph.edges) {
    if (edge.target !== target) continue;
    const seen = lit.get(edge.source);
    if (seen !== undefined && seen > bestSeen) {
      best = edge.source;
      bestSeen = seen;
    }
  }
  return best ?? INDEX;
}

export class Sessions extends EventEmitter<{ event: [FireflyEvent] }> {
  private readonly sessions = new Map<string, Session>();
  private readonly log: FireflyEvent[] = [];
  private readonly file: string;

  constructor(
    stateDir: string,
    private readonly root: string,
  ) {
    super();
    fs.mkdirSync(stateDir, { recursive: true });
    this.file = path.join(stateDir, "events.jsonl");
    this.load();
  }

  // ------------------------------------------------------------- recording

  start(session: string, client?: string): FireflyEvent {
    return this.record({ session, type: "session-start", ...(client ? { client } : {}) });
  }

  enlighten(session: string, target: string): FireflyEvent {
    const lit = this.sessions.get(session)?.lit ?? new Map<string, number>();
    const from = inferFrom(lit, target, buildGraph(this.root));
    return this.record({ session, type: "enlighten", path: target, ...(from ? { from } : {}) });
  }

  write(session: string, target: string, created: boolean, indexes: string[]): FireflyEvent {
    return this.record({
      session,
      type: "write",
      path: target,
      created,
      ...(indexes.length ? { indexes } : {}),
    });
  }

  link(session: string, from: string, to: string): FireflyEvent {
    return this.record({ session, type: "link", path: from, to });
  }

  externalEdit(target: string, change: "add" | "change" | "remove"): FireflyEvent {
    return this.record({ session: null, type: "external-edit", path: target, change });
  }

  private record(fields: Omit<FireflyEvent, "ts">): FireflyEvent {
    const event: FireflyEvent = { ts: new Date().toISOString(), ...fields };
    fs.appendFileSync(this.file, `${JSON.stringify(event)}\n`);
    this.apply(event);
    this.emit("event", event);
    return event;
  }

  // --------------------------------------------------------------- reading

  /** Sessions, most recently active first. */
  list(): SessionSummary[] {
    return [...this.sessions.values()]
      .map(summarise)
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  }

  /** The session the map follows by default. */
  latest(): SessionSummary | undefined {
    return this.list()[0];
  }

  state(id: string): SessionState | undefined {
    const session = this.sessions.get(id);
    if (!session) return undefined;
    return {
      ...summarise(session),
      lit: [...session.lit.entries()].sort((a, b) => a[1] - b[1]).map(([p]) => p),
      latest: session.latest,
      trail: [...session.trail],
    };
  }

  /** Events oldest first. A session's list includes edits made outside any session. */
  events(session?: string): FireflyEvent[] {
    if (session === undefined) return [...this.log];
    return this.log.filter((e) => e.session === session || e.session === null);
  }

  // -------------------------------------------------------------- internals

  private load(): void {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, "utf8");
    } catch {
      return;
    }
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line) as FireflyEvent;
        if (typeof event.ts === "string" && typeof event.type === "string") this.apply(event);
      } catch {
        // A damaged line must not take the whole log down with it.
      }
    }
  }

  private apply(event: FireflyEvent): void {
    this.log.push(event);
    if (event.session === null || event.session === undefined) return;

    let session = this.sessions.get(event.session);
    if (!session) {
      session = {
        id: event.session,
        client: null,
        startedAt: event.ts,
        lastActiveAt: event.ts,
        events: 0,
        lit: new Map(),
        trail: [],
        latest: null,
        clock: 0,
      };
      this.sessions.set(event.session, session);
    }
    session.lastActiveAt = event.ts;
    session.events++;
    if (event.client) session.client = event.client;

    if (event.type === "enlighten" && event.path) {
      session.lit.set(event.path, ++session.clock);
      session.latest = event.path;
      if (event.from) session.trail.push({ from: event.from, to: event.path });
    }
  }
}

function summarise(session: Session): SessionSummary {
  return {
    id: session.id,
    client: session.client,
    startedAt: session.startedAt,
    lastActiveAt: session.lastActiveAt,
    events: session.events,
  };
}
