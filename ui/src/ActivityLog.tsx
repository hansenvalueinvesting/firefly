import { useState } from "react";
import type { FireflyEvent, SessionSummary, Thinking, ThinkingOption, ThinkingStep } from "./api";

export const timeOf = (ts: string) =>
  new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const time = timeOf;

/** How a session is named everywhere: the agent's name plus a short id, since two sessions can share a name. */
export const sessionLabel = (agent: string | null | undefined, id: string) => `${agent ?? "Agent"} ${id.slice(0, 4)}`;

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

/** Tag colours for telling sessions apart. None is the amber or green the map gives meaning to. */
const TAG_COLORS = ["#8FB8FF", "#D7A6FF", "#FF9DB5", "#7FD8E6", "#C9C27A", "#B0B6C8"];

export function tagColor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TAG_COLORS[hash % TAG_COLORS.length]!;
}

/**
 * What a row is called: the call the agent made. A search is what an enlighten
 * call does with words. A change you make on the map is named for what you did.
 */
function nameOfAction(event: FireflyEvent): string {
  if (event.tool) return event.tool;
  if (event.type === "search") return "enlighten";
  if (event.actor === "user") return event.type === "write" ? "new" : event.type === "modify" ? "edit" : event.type;
  // Calls logged before remember and forget existed.
  return event.type === "write" ? "remember" : event.type === "delete" ? "forget" : event.type === "modify" ? "change" : event.type;
}

function describe(event: FireflyEvent): string {
  if (event.tool === "remember" && event.path) {
    const where = `${event.path}${event.type === "write" && event.created ? " (new)" : " (added to)"}`;
    return event.query ? `"${event.query}" → ${where}` : where;
  }
  if (event.tool === "forget") {
    if (event.type === "search") {
      const found = event.thinking?.found;
      return `"${event.query ?? ""}" → ${found ? `showed ${nameOf(found, Boolean(event.thinking?.folder))}, deleted nothing` : "nothing fit"}`;
    }
    const where = `${event.path} (${event.type === "delete" ? "deleted" : "text taken out"})`;
    return event.query ? `"${event.query}" → ${where}` : where;
  }
  switch (event.type) {
    case "session-start":
      return "connected";
    case "session-end":
      return "disconnected";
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
      // One enlighten call: what it was asked for and what it opened (the read that follows is folded in).
      const asked = `"${event.query ?? ""}"`;
      const t = event.thinking;
      if (!t) return asked;
      return t.found ? `${asked} → ${nameOf(t.found, Boolean(t.folder))}` : `${asked} → nothing fit`;
    }
    case "split":
      return `${event.path} (too long: split triggered)`;
    case "link":
      return `${event.path} → ${event.to}`;
    case "rewind":
      return `took back the last ${event.steps === undefined || event.steps === 1 ? "change" : `${event.steps} changes`}`;
    case "external-edit":
      return `${event.path} (${event.change === "remove" ? "removed" : "edited"} outside firefly)`;
    default:
      return event.path ?? "";
  }
}

/** A memory by its file name, or a folder (given as its own memory) by its folder name. */
function nameOf(path: string, folder: boolean): string {
  const parts = path.split("/");
  return folder ? `${parts[parts.length - 2] ?? path}/` : (parts[parts.length - 1] ?? path);
}

const isFolderMemory = (path: string) => {
  const parts = path.split("/");
  return parts.length > 1 && parts[parts.length - 1] === `${parts[parts.length - 2]}.md`;
};

/** Why a step went where it went, in plain words. */
function why(step: ThinkingStep): string {
  const picked = step.options.find((o) => o.path === step.picked);
  const name = picked ? nameOf(picked.path, picked.folder) : "";
  const margin = step.options.length < 2 ? ", the only match" : step.clear ? ", a clear win" : ", ahead of the rest";
  switch (step.outcome) {
    case "in":
      return `Went into ${name}${margin}.`;
    case "landed":
      return `Landed on ${name}${margin}.`;
    case "tie":
      return "Stopped here: the top matches were about equal, so the answer is this whole folder.";
    case "broad":
      return `Stopped here: no clear winner inside, and the folder's own memory fits about as well (${step.own.toFixed(2)}).`;
    case "itself":
      return `Stopped here: the folder's own memory fits best (${step.own.toFixed(2)}).`;
    default:
      return "Stopped here: nothing inside fits, so the answer is the folder's own memory.";
  }
}

/** The steps of an enlighten search, opened from its row in the log. */
function ThinkingSteps({ thinking, onSelect }: { thinking: Thinking; onSelect: (path: string) => void }) {
  const option = (o: ThinkingOption, picked: boolean) => (
    <button key={o.path} type="button" className={`thinking-option${picked ? " picked" : ""}`} onClick={() => onSelect(o.path)} title={o.path}>
      {nameOf(o.path, o.folder)} <span className="thinking-score">{o.score.toFixed(2)}</span>
    </button>
  );
  if (thinking.steps.length === 0) {
    return (
      <div className="thinking">
        <p className="thinking-why">Nothing in the memory fit, so nothing came back.</p>
      </div>
    );
  }
  const runnerUp = thinking.runnerUp;
  return (
    <div className="thinking">
      <ol className="thinking-steps">
        {thinking.steps.map((step, i) => (
          <li key={`${step.folder}-${i}`}>
            <span className="thinking-where">In {step.folder}</span>
            {step.options.length > 0 && <span className="thinking-options">{step.options.map((o) => option(o, o.path === step.picked))}</span>}
            <span className="thinking-why">{why(step)}</span>
          </li>
        ))}
      </ol>
      {runnerUp && (
        <p className="thinking-why">
          Also close:{" "}
          <button type="button" className="thinking-option" onClick={() => onSelect(runnerUp)} title={runnerUp}>
            {nameOf(runnerUp, isFolderMemory(runnerUp))}
          </button>
        </p>
      )}
      {thinking.unknown && thinking.unknown.length > 0 && (
        <p className="thinking-why">
          No memory has the word{thinking.unknown.length === 1 ? "" : "s"}: {thinking.unknown.join(", ")}.
        </p>
      )}
      <p className="thinking-note">Each score adds how well the words match and how well the meaning matches, up to 1 each.</p>
    </div>
  );
}

/**
 * One enlighten call by words records a search and then the read of what it found.
 * Drop that read, so the call shows as one row. Events are oldest first.
 */
function foldReads(events: FireflyEvent[]): FireflyEvent[] {
  const pending = new Map<string, string>();
  return events.filter((event) => {
    if (!event.session) return true;
    const found = pending.get(event.session);
    pending.delete(event.session);
    if (event.type === "search") {
      if (event.thinking?.found) pending.set(event.session, event.thinking.found);
      return true;
    }
    return !(event.type === "enlighten" && event.path === found);
  });
}

/** A search is what an enlighten call does with words, so it is drawn as the enlighten it is. */
const shownType = (type: FireflyEvent["type"]) => (type === "search" ? "enlighten" : type);

/** What a remember or forget call did, opened from its row in the log. */
function CallDetail({ event, onSelect }: { event: FireflyEvent; onSelect: (path: string) => void }) {
  const gone = event.type === "delete";
  return (
    <div className="thinking">
      {event.query && <p className="thinking-why">Asked for "{event.query}".</p>}
      {event.text ? (
        <>
          <p className="thinking-why">{event.tool === "remember" ? "Saved:" : "Taken out:"}</p>
          <blockquote className="log-text">{event.text}</blockquote>
        </>
      ) : (
        event.tool === "forget" && <p className="thinking-why">{gone ? "The whole memory was deleted. It is in the trash for a month." : "Nothing was deleted: firefly showed the memory it found."}</p>
      )}
      {event.path && !gone && (
        <p className="thinking-why">
          {event.tool === "remember" ? (event.type === "write" && event.created ? "Made a new memory:" : "Added to:") : "In:"}{" "}
          <button type="button" className="thinking-option" onClick={() => onSelect(event.path!)} title={event.path}>
            {nameOf(event.path, isFolderMemory(event.path))}
          </button>
        </p>
      )}
      {event.thinking && event.query && <ThinkingSteps thinking={event.thinking} onSelect={onSelect} />}
    </div>
  );
}

interface Props {
  /** Oldest first, as the server sends them. */
  events: FireflyEvent[];
  sessions: SessionSummary[];
  /** The session the map is showing, or null when there is none yet. */
  current: string | null;
  /** True when showing every session together (and the map follows the latest). */
  following: boolean;
  onChoose: (id: string | null) => void;
  onSelect: (path: string) => void;
}

export function ActivityLog({ events, sessions, current, following, onChoose, onSelect }: Props) {
  const newestFirst = foldReads(events).reverse();
  const names = new Map(sessions.map((s) => [s.id, s.client]));
  const label = (id: string) => sessionLabel(names.get(id), id);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((was) => {
      const now = new Set(was);
      if (now.has(key)) now.delete(key);
      else now.add(key);
      return now;
    });

  return (
    <div className="log">
      <label className="log-session">
        <span>Show</span>
        <select
          value={following ? "" : (current ?? "")}
          onChange={(e) => onChoose(e.target.value === "" ? null : e.target.value)}
        >
          <option value="">All sessions</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {label(s.id)} · started {time(s.startedAt)}
            </option>
          ))}
        </select>
      </label>

      {newestFirst.length === 0 ? (
        <p className="empty">Nothing yet. Activity appears here as an agent uses its memory.</p>
      ) : (
        <ol className="log-list">
          {newestFirst.map((event, i) => {
            const clickable = event.path !== undefined && event.change !== "remove" && event.type !== "delete";
            const row = (
              <>
                <span className={`log-icon ${shownType(event.type)}`} aria-hidden="true">
                  {ICONS[shownType(event.type)]}
                </span>
                <span className="log-meta">
                  <span className="log-time">{time(event.ts)}</span>
                  <span className="log-type">{nameOfAction(event)}</span>
                  {event.session ? (
                    <span className="log-who" style={{ color: tagColor(event.session) }} title={`Session ${event.session}`}>
                      {label(event.session)}
                    </span>
                  ) : event.actor === "user" ? (
                    <span className="log-who you">you</span>
                  ) : (
                    <span className="log-who outside">outside firefly</span>
                  )}
                </span>
                <span className="log-path">{describe(event)}</span>
              </>
            );
            const key = `${event.ts}-${newestFirst.length - i}`;
            if (event.tool) {
              const expanded = open.has(key);
              return (
                <li key={key}>
                  <button type="button" className="log-row" aria-expanded={expanded} onClick={() => toggle(key)}>
                    {row}
                    <span className="log-more">{expanded ? "Hide what happened" : "Show what happened"}</span>
                  </button>
                  {expanded && <CallDetail event={event} onSelect={onSelect} />}
                </li>
              );
            }
            if (event.type === "search" && event.thinking) {
              const expanded = open.has(key);
              return (
                <li key={key}>
                  <button type="button" className="log-row" aria-expanded={expanded} onClick={() => toggle(key)}>
                    {row}
                    <span className="log-more">{expanded ? "Hide how it was found" : "Show how it was found"}</span>
                  </button>
                  {expanded && <ThinkingSteps thinking={event.thinking} onSelect={onSelect} />}
                </li>
              );
            }
            return (
              <li key={key}>
                {clickable ? (
                  <button type="button" className="log-row" onClick={() => onSelect(event.path!)}>
                    {row}
                  </button>
                ) : (
                  <div className="log-row">{row}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
