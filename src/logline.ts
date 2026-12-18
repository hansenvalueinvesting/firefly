import type { FireflyEvent } from "./sessions.js";

/**
 * The activity log as it appears in the terminal: one line per action, with
 * the same icons, session labels and colours as the Activity tab on the map.
 */

const ICONS: Record<FireflyEvent["type"], string> = {
  "session-start": "◌",
  "session-end": "○",
  enlighten: "✦",
  write: "✎",
  modify: "✐",
  delete: "✕",
  move: "➜",
  review: "☰",
  search: "⌕",
  split: "✂",
  link: "↔",
  rewind: "↺",
  "external-edit": "!",
};

// The map's colours: amber for enlighten, green for write and link.
const AMBER = [255, 179, 71] as const;
const GREEN = [124, 255, 178] as const;
const RED = [255, 143, 143] as const;
const MUTED = [125, 125, 138] as const;

/** Session tag colours, the same set and order as the Activity tab uses. */
const TAGS = [
  [143, 184, 255],
  [215, 166, 255],
  [255, 157, 181],
  [127, 216, 230],
  [201, 194, 122],
  [176, 182, 200],
] as const;

function tagColor(id: string): readonly [number, number, number] {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TAGS[hash % TAGS.length]!;
}

const TYPE_COLORS: Record<FireflyEvent["type"], readonly [number, number, number]> = {
  "session-start": MUTED,
  "session-end": MUTED,
  enlighten: AMBER,
  write: GREEN,
  modify: GREEN,
  delete: RED,
  move: GREEN,
  review: MUTED,
  search: AMBER,
  split: AMBER,
  link: GREEN,
  rewind: GREEN,
  "external-edit": RED,
};

/** The three calls that change memory, drawn as on the map: a node added, a node struck out, a moon. */
const TOOL_ICONS = { remember: "⊕", forget: "⊘", dream: "☾" } as const;
const MOON = [168, 180, 255] as const;

const WHO_WIDTH = 18;
const TYPE_WIDTH = 13;

export function sessionLabel(agent: string | null, id: string): string {
  return `${agent ?? "Agent"} ${id.slice(0, 4)}`;
}

/** What a line is called: the call the agent made, as on the map's Activity tab. */
function nameOfAction(event: FireflyEvent): string {
  if (event.tool) return event.tool;
  if (event.type === "search") return "enlighten";
  if (event.actor === "user") return event.type === "write" ? "new" : event.type === "modify" ? "edit" : event.type;
  return event.type === "write" ? "remember" : event.type === "delete" ? "forget" : event.type === "modify" ? "change" : event.type;
}

const dreamLines = (event: FireflyEvent) => (event.text ?? "").split("\n").filter(Boolean);

/** True for a dream call that only read a folder and left it as it is. */
const quietDream = (event: FireflyEvent) => dreamLines(event).every((l) => /^(Read|Left|Next)/.test(l));

function describe(event: FireflyEvent): string {
  // Where the dream goes next is not something it did.
  if (event.tool === "dream") return dreamLines(event).filter((l) => !l.startsWith("Next:")).join(" ");
  if (event.tool === "remember" && event.path) {
    const where = `${event.path}${event.type === "write" && event.created ? " (new)" : " (added to)"}`;
    return event.query ? `"${event.query}" → ${where}` : where;
  }
  if (event.tool === "forget") {
    if (event.type === "search") return `"${event.query ?? ""}" → ${event.thinking?.found ? "not sure which part" : "nothing fit"}, nothing forgotten`;
    const where = `${event.path} (${event.type === "delete" ? "whole memory" : "one part"})`;
    return event.query ? `"${event.query}" → ${where}` : where;
  }
  switch (event.type) {
    case "session-start":
      return "connected";
    case "session-end":
      return "disconnected";
    case "enlighten":
      return event.from ? `${event.path}  ← ${event.from}` : (event.path ?? "");
    case "write":
      return `${event.path}${event.created ? " (new)" : ""}`;
    case "modify":
      return `${event.path} (changed)`;
    case "delete":
      return `${event.path} (deleted)`;
    case "move":
      return `${event.from} → ${event.path}`;
    case "review":
      return "looked over the whole memory";
    case "search": {
      // One enlighten call: what it was asked for and what it opened. The read that follows is folded in.
      const asked = `"${event.query ?? ""}"`;
      const t = event.thinking;
      if (!t) return asked;
      return t.found ? `${asked} → ${t.found}` : `${asked} → nothing fit`;
    }
    case "split":
      return `${event.path} (too long: split triggered)`;
    case "link":
      return `${event.path} → ${event.to}`;
    case "rewind":
      return `took back the last ${event.steps === undefined || event.steps === 1 ? "change" : `${event.steps} changes`}`;
    case "external-edit":
      return `${event.path} (${event.change === "remove" ? "removed" : "edited"} outside firefly)`;
  }
}

export const logHeader = (color: boolean) => {
  const title = "Activity";
  const hint = "every session, as it happens";
  return color ? `\x1b[1m${title}\x1b[0m  ${paint(hint, MUTED, true)}` : `${title}  (${hint})`;
};

function paint(text: string, rgb: readonly [number, number, number], color: boolean): string {
  return color ? `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m${text}\x1b[0m` : text;
}

const fit = (text: string, width: number) =>
  text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width);

/**
 * One enlighten call by words records a search and then the read of what it found. This keeps
 * the search line and drops that read, so the log shows the call once. Returns false for a line to drop.
 */
export function createFolder(): (event: FireflyEvent, firefly?: string) => boolean {
  const pending = new Map<string, string>();
  return (event, firefly = "") => {
    if (!event.session) return true;
    // A dream shows where it starts, what it changes and where it ends: not every folder it only read.
    if (event.tool === "dream") return event.type === "review" && !quietDream(event);
    const key = `${firefly}|${event.session}`;
    const found = pending.get(key);
    pending.delete(key);
    if (event.type === "search") {
      if (event.thinking?.found) pending.set(key, event.thinking.found);
      return true;
    }
    return !(event.type === "enlighten" && event.path === found);
  };
}

/** A moment as a full timestamp, in this computer's time zone: "16/12/26 14:03:22". Never the time alone. */
export function stamp(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${two(d.getFullYear() % 100)} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** One event as one terminal line. */
export function formatEvent(event: FireflyEvent, agent: string | null, color: boolean, firefly?: string): string {
  const time = stamp(event.ts);
  const who = event.session
    ? paint(fit(sessionLabel(agent, event.session), WHO_WIDTH), tagColor(event.session), color)
    : event.actor === "user"
      ? paint(fit("you (on the map)", WHO_WIDTH), [228, 228, 234], color)
      : paint(fit("outside firefly", WHO_WIDTH), RED, color);
  // A search is what an enlighten call does with words, so it is shown as the enlighten it is.
  const type = event.type === "search" ? "enlighten" : event.type;
  const icon = event.tool ? TOOL_ICONS[event.tool] : ICONS[type];
  const tint = event.tool === "dream" ? MOON : event.tool === "remember" ? GREEN : event.tool === "forget" ? RED : TYPE_COLORS[type];
  const action = paint(`${icon} ${nameOfAction(event).padEnd(TYPE_WIDTH)}`, tint, color);
  // Named only when it is not the main firefly, so a single-firefly log reads as it always has.
  const where = firefly ? `${paint(`[${firefly}]`, MUTED, color)} ` : "";
  return `  ${paint(time, MUTED, color)}  ${who}  ${action}  ${where}${describe(event)}`;
}
