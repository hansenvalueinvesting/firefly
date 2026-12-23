import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { buildGraph, type Graph } from "./graph.js";
import { CORE } from "./memory.js";
import type { Step } from "./search.js";

/**
 * Everything that happens to the memory is one event. Events are appended as
 * rows to <home>/activity-log.md, a markdown table anyone can open and read.
 * The log survives restarts, and each session's lit nodes and trail are
 * rebuilt from it.
 */
export type EventType =
  | "session-start"
  | "session-end"
  | "enlighten"
  | "write"
  | "modify"
  | "delete"
  | "move"
  | "review"
  | "search"
  | "split"
  | "link"
  | "rewind"
  | "external-edit";

export interface FireflyEvent {
  ts: string;
  /** The agent session, or null for something that happened outside any session. */
  session: string | null;
  /** Set when a person did this from the map, rather than an agent or an outside edit. */
  actor?: "user";
  type: EventType;
  /** The memory file the event is about. */
  path?: string;
  /** enlighten: where the agent came from (the lit trail edge runs from → path). move: where the memory was. */
  from?: string;
  /** link: the memory that `path` now points to. */
  to?: string;
  /** write: true when the file was new. */
  created?: boolean;
  /** write and delete: other files firefly updated alongside (mostly folder memories). rewind: the files put back. */
  indexes?: string[];
  /** external-edit: what happened to the file. */
  change?: "add" | "change" | "remove";
  /** rewind: how many changes were taken back. */
  steps?: number;
  /** search: the words the agent searched for. */
  query?: string;
  /** search: how firefly found its answer, step by step. */
  thinking?: Thinking;
  /** session-start: the agent's name, as it introduced itself. */
  client?: string;
  /** The call the agent made, when it was remember or forget: what the log shows in place of write, modify or delete. */
  tool?: "remember" | "forget" | "dream";
  /** remember: what was saved. forget: the text taken out (none when the whole memory went, or nothing did). rewind: the change undone or redone. */
  text?: string;
}

/** What a remember or forget call was asked and what it did, kept for the activity log. */
export interface Call {
  tool: "remember" | "forget" | "dream";
  /** The topic it was given, when firefly had to find the memory. */
  query?: string;
  thinking?: Thinking;
  text?: string;
}

/** How much of a call's text the log keeps: enough to see what happened, not a second copy of the memory. */
const LOGGED_TEXT = 600;
const called = (call?: Call) =>
  call
    ? {
        tool: call.tool,
        ...(call.query ? { query: call.query } : {}),
        ...(call.thinking ? { thinking: call.thinking } : {}),
        ...(call.text ? { text: call.text.length > LOGGED_TEXT ? `${call.text.slice(0, LOGGED_TEXT)}…` : call.text } : {}),
      }
    : {};

/** How an enlighten search reached its answer, kept for the activity log. */
export interface Thinking {
  /** Each folder looked into, from "peripheral/" down. Empty when nothing fit. */
  steps: Step[];
  /** The memory, or the folder's own memory, it ended on. */
  found?: string;
  /** True when it ended on a folder. */
  folder?: boolean;
  runnerUp?: string;
  /** Up to two more memories that came close. */
  also?: string[];
  /** Words looked for that no memory holds. */
  unknown?: string[];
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
 * contains the target (its folder's own memory) or links to it. With nothing lit
 * that leads there, the path starts at core, which every session holds.
 */
export function inferFrom(
  lit: ReadonlyMap<string, number>,
  target: string,
  graph: Graph,
): string | undefined {
  if (target === CORE) return undefined;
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
  return best ?? CORE;
}

// ------------------------------------------------------- the markdown log

const HEADER_ROW = "| Time | Session | Agent | Action | Memory | Came from | Links to | Note | Indexes updated | Details |";
const HEADER_LINE = "|---|---|---|---|---|---|---|---|---|---|";
/** The header before 0.4.1, without Details; updated in place on start. */
const OLD_HEADER = "| Time | Session | Agent | Action | Memory | Came from | Links to | Note | Indexes updated |\n|---|---|---|---|---|---|---|---|---|\n";

const LOG_HEADER = `# firefly activity log

Everything that has happened to the memory, oldest first. firefly adds a row
for each action and reads this file when it starts, so leave the table's shape
as it is. This file belongs to the app; it is not part of the memory.

${HEADER_ROW}
${HEADER_LINE}
`;

const NOTES: Record<string, string> = { add: "added", change: "changed", remove: "removed" };
const CHANGES: Record<string, FireflyEvent["change"]> = { added: "add", changed: "change", removed: "remove" };
const TYPES = new Set<string>([
  "session-start",
  "session-end",
  "enlighten",
  "write",
  "modify",
  "delete",
  "move",
  "review",
  "search",
  "split",
  "link",
  "rewind",
  "external-edit",
]);
const USER = "you (on the map)";
const OUTSIDE = "outside firefly";

const cell = (value: string | undefined) => (value ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\s+/g, " ");

/** One event as a table row. */
export function toRow(event: FireflyEvent, agent: string | null): string {
  const note =
    event.type === "write"
      ? event.created
        ? "new"
        : "updated"
      : event.type === "rewind"
        ? `${event.steps ?? 1} ${event.steps === 1 || event.steps === undefined ? "change" : "changes"}${event.text ? `, ${event.text}` : ""}`
        : event.type === "search"
          ? event.query
          : event.change
            ? NOTES[event.change]
            : "";
  return `| ${[
    event.ts,
    event.session ?? (event.actor === "user" ? USER : OUTSIDE),
    agent ?? "",
    event.type,
    event.path,
    event.from,
    event.to,
    note,
    event.indexes?.join(", "),
    // A remember or forget call keeps what it was asked and what it saved or took out; a plain search keeps its steps.
    event.tool
      ? JSON.stringify({ tool: event.tool, query: event.type === "search" ? undefined : event.query, thinking: event.thinking, text: event.text })
      : event.thinking
        ? JSON.stringify(event.thinking)
        : undefined,
  ]
    .map(cell)
    .join(" | ")} |`;
}

/** A table row back into an event, or undefined for anything that is not one. */
export function fromRow(line: string): FireflyEvent | undefined {
  if (!line.startsWith("|")) return undefined;
  // Split on bars that are not escaped, then undo the escaping.
  const cells: string[] = [];
  let current = "";
  for (let i = 1; i < line.length; i++) {
    const char = line[i]!;
    if (char === "\\" && i + 1 < line.length) current += line[++i];
    else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else current += char;
  }
  const [ts, session, agent, type, target, from, to, note, indexes, details] = cells;
  if (!ts || !type || !TYPES.has(type) || Number.isNaN(Date.parse(ts))) return undefined;

  const event: FireflyEvent = {
    ts,
    session: !session || session.toLowerCase() === OUTSIDE || session === USER ? null : session,
    type: type as EventType,
  };
  if (session === USER) event.actor = "user";
  if (target) event.path = target;
  if (from) event.from = from;
  if (to) event.to = to;
  if (type === "write") event.created = note === "new";
  if (type === "external-edit" && note && CHANGES[note]) event.change = CHANGES[note];
  if (type === "search" && note) event.query = note;
  if (details) {
    try {
      const kept = JSON.parse(details) as Thinking & Partial<Call>;
      if (kept?.tool === "remember" || kept?.tool === "forget" || kept?.tool === "dream") {
        event.tool = kept.tool;
        if (typeof kept.query === "string") event.query = kept.query;
        if (typeof kept.text === "string") event.text = kept.text;
        if (Array.isArray(kept.thinking?.steps)) event.thinking = kept.thinking;
      } else if (type === "search" && Array.isArray(kept?.steps)) event.thinking = kept;
    } catch {
      // A damaged details cell loses only the steps, never the row.
    }
  }
  if (type === "rewind") {
    event.steps = Number.parseInt(note ?? "", 10) || 1;
    const what = /^\d+ changes?, (.+)$/.exec(note ?? "")?.[1];
    if (what) event.text = what;
  }
  if (indexes) event.indexes = indexes.split(", ");
  if (type === "session-start" && agent) event.client = agent;
  return event;
}

export class Sessions extends EventEmitter<{ event: [FireflyEvent] }> {
  private readonly sessions = new Map<string, Session>();
  private readonly log: FireflyEvent[] = [];

  /**
   * @param file    the markdown log, e.g. <home>/activity-log.md
   * @param root    the memory folder, used to work out trails
   * @param legacy  an old events.jsonl to carry over, if there is one
   */
  constructor(
    private readonly file: string,
    private readonly root: string,
    legacy?: string,
  ) {
    super();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, LOG_HEADER);
      if (legacy) this.carryOver(legacy);
    }
    this.load();
  }

  // ------------------------------------------------------------- recording

  start(session: string, client?: string): FireflyEvent {
    return this.record({ session, type: "session-start", ...(client ? { client } : {}) });
  }

  /** The agent disconnected. Its lit nodes and log stay; it just is not live any more. */
  end(session: string): FireflyEvent {
    return this.record({ session, type: "session-end" });
  }

  enlighten(session: string, target: string): FireflyEvent {
    const lit = this.sessions.get(session)?.lit ?? new Map<string, number>();
    const from = inferFrom(lit, target, buildGraph(this.root));
    return this.record({ session, type: "enlighten", path: target, ...(from ? { from } : {}) });
  }

  write(session: string | null, target: string, created: boolean, indexes: string[], call?: Call): FireflyEvent {
    return this.record({
      session,
      ...(session ? {} : { actor: "user" as const }),
      type: "write",
      path: target,
      created,
      ...(indexes.length ? { indexes } : {}),
      ...called(call),
    });
  }

  /** Part of a memory was changed. `session` is null when a person did it from the map. */
  modify(session: string | null, target: string, call?: Call): FireflyEvent {
    return this.record({ session, ...(session ? {} : { actor: "user" as const }), type: "modify", path: target, ...called(call) });
  }

  /** A memory was deleted. `session` is null when a person did it from the map. */
  remove(session: string | null, target: string, alsoChanged: string[], call?: Call): FireflyEvent {
    return this.record({
      session,
      ...(session ? {} : { actor: "user" as const }),
      type: "delete",
      path: target,
      ...(alsoChanged.length ? { indexes: alsoChanged } : {}),
      ...called(call),
    });
  }

  /** A memory or a folder was moved from one place to another. `session` is null when a person did it from the map. */
  move(session: string | null, from: string, to: string, alsoChanged: string[], call?: Call): FireflyEvent {
    return this.record({
      session,
      ...(session ? {} : { actor: "user" as const }),
      type: "move",
      path: to,
      from,
      ...(alsoChanged.length ? { indexes: alsoChanged } : {}),
      ...called(call),
    });
  }

  /** One call of dream: what it read and what it changed, as one row of the log. */
  dream(session: string, text: string): FireflyEvent {
    return this.record({ session, type: "review", ...called({ tool: "dream", text }) });
  }

  /** The agent looked over the whole memory to sort it. */
  review(session: string): FireflyEvent {
    return this.record({ session, type: "review" });
  }

  /** The agent looked for something by what it is about, and how firefly found it. */
  search(session: string, query: string, thinking?: Thinking, tool?: Call["tool"]): FireflyEvent {
    return this.record({ session, type: "search", query, ...(thinking ? { thinking } : {}), ...(tool ? { tool } : {}) });
  }

  /** firefly asked the agent to split a memory that has grown too long. */
  split(session: string, path: string): FireflyEvent {
    return this.record({ session, type: "split", path });
  }

  link(session: string, from: string, to: string): FireflyEvent {
    return this.record({ session, type: "link", path: from, to });
  }

  /** Recent changes were taken back. `session` is null when a person did it from the map. */
  rewind(session: string | null, steps: number, putBack: string[], what?: string): FireflyEvent {
    return this.record({
      session,
      ...(session ? {} : { actor: "user" as const }),
      type: "rewind",
      steps,
      ...(what ? { text: what } : {}),
      ...(putBack.length ? { indexes: putBack } : {}),
    });
  }

  externalEdit(target: string, change: "add" | "change" | "remove"): FireflyEvent {
    return this.record({ session: null, type: "external-edit", path: target, change });
  }

  private record(fields: Omit<FireflyEvent, "ts">): FireflyEvent {
    const event: FireflyEvent = { ts: new Date().toISOString(), ...fields };
    this.apply(event);
    this.append(event);
    this.emit("event", event);
    return event;
  }

  // --------------------------------------------------------------- reading

  /** Sessions, most recently active first. */
  list(): SessionSummary[] {
    // Newest first. Two sessions active in the same millisecond tie, and then the
    // one that started later comes first.
    return [...this.sessions.values()]
      .reverse()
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

  private append(event: FireflyEvent): void {
    const agent = event.session ? (this.sessions.get(event.session)?.client ?? null) : null;
    // If someone edited the file and left no final newline, start a fresh line.
    let gap = "";
    try {
      const size = fs.statSync(this.file).size;
      if (size > 0) {
        const fd = fs.openSync(this.file, "r");
        const last = Buffer.alloc(1);
        fs.readSync(fd, last, 0, 1, size - 1);
        fs.closeSync(fd);
        if (last.toString() !== "\n") gap = "\n";
      }
    } catch {
      // The append below recreates the file if it has gone.
    }
    fs.appendFileSync(this.file, `${gap}${toRow(event, agent)}\n`);
  }

  private load(): void {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, "utf8");
    } catch {
      return;
    }
    // A log from before 0.4.1 gets the Details column in its header; old rows simply leave it empty.
    const old = raw.indexOf(OLD_HEADER);
    if (old !== -1 && old < 1000) {
      raw = raw.slice(0, old) + `${HEADER_ROW}\n${HEADER_LINE}\n` + raw.slice(old + OLD_HEADER.length);
      fs.writeFileSync(this.file, raw);
    }
    for (const line of raw.split("\n")) {
      // Anything that is not a valid row (headings, notes, a damaged line) is skipped.
      const event = fromRow(line.trim());
      if (event) this.apply(event);
    }
  }

  /** Move an old events.jsonl into the markdown log, then remove it. */
  private carryOver(legacy: string): void {
    let raw: string;
    try {
      raw = fs.readFileSync(legacy, "utf8");
    } catch {
      return;
    }
    const agents = new Map<string, string>();
    const rows: string[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line) as FireflyEvent;
        if (typeof event.ts !== "string" || !TYPES.has(event.type)) continue;
        if (event.session && event.client) agents.set(event.session, event.client);
        rows.push(toRow(event, event.session ? (agents.get(event.session) ?? null) : null));
      } catch {
        // Skip a damaged line.
      }
    }
    if (rows.length) fs.appendFileSync(this.file, `${rows.join("\n")}\n`);
    try {
      fs.rmSync(legacy);
      fs.rmdirSync(path.dirname(legacy)); // only succeeds if the old folder is now empty
    } catch {
      // Leaving the old file behind is harmless.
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
