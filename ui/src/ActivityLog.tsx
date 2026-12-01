import type { FireflyEvent, SessionSummary } from "./api";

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

function describe(event: FireflyEvent): string {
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
    case "search":
      return `searched for "${event.query ?? ""}"`;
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
  const newestFirst = [...events].reverse();
  const names = new Map(sessions.map((s) => [s.id, s.client]));
  const label = (id: string) => sessionLabel(names.get(id), id);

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
                <span className={`log-icon ${event.type}`} aria-hidden="true">
                  {ICONS[event.type]}
                </span>
                <span className="log-meta">
                  <span className="log-time">{time(event.ts)}</span>
                  <span className="log-type">{event.type}</span>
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
            return (
              <li key={`${event.ts}-${newestFirst.length - i}`}>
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
