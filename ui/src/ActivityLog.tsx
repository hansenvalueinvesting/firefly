import type { FireflyEvent, SessionSummary } from "./api";

const time = (ts: string) =>
  new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

const ICONS: Record<FireflyEvent["type"], string> = {
  "session-start": "◌",
  enlighten: "✦",
  write: "✎",
  link: "↔",
  "external-edit": "!",
};

function describe(event: FireflyEvent): string {
  switch (event.type) {
    case "session-start":
      return `${event.client ?? "An agent"} connected`;
    case "write":
      return `${event.path}${event.created ? " (new)" : ""}`;
    case "link":
      return `${event.path} → ${event.to}`;
    case "external-edit":
      return `${event.path} (${event.change === "remove" ? "removed" : "edited"} outside Firefly)`;
    default:
      return event.path ?? "";
  }
}

interface Props {
  /** Oldest first, as the server sends them. */
  events: FireflyEvent[];
  sessions: SessionSummary[];
  /** The session being shown, or null when there is none yet. */
  current: string | null;
  following: boolean;
  onChoose: (id: string | null) => void;
  onSelect: (path: string) => void;
}

export function ActivityLog({ events, sessions, current, following, onChoose, onSelect }: Props) {
  const newestFirst = [...events].reverse();

  return (
    <div className="log">
      <label className="log-session">
        <span>Session</span>
        <select
          value={following ? "" : (current ?? "")}
          onChange={(e) => onChoose(e.target.value === "" ? null : e.target.value)}
        >
          <option value="">Latest (follow)</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.client ?? "Agent"} · {time(s.startedAt)} · {s.id.slice(0, 6)}
            </option>
          ))}
        </select>
      </label>

      {newestFirst.length === 0 ? (
        <p className="empty">Nothing yet. Activity appears here as an agent uses its memory.</p>
      ) : (
        <ol className="log-list">
          {newestFirst.map((event, i) => {
            const clickable = event.path !== undefined && event.change !== "remove";
            const row = (
              <>
                <span className={`log-icon ${event.type}`} aria-hidden="true">
                  {ICONS[event.type]}
                </span>
                <span className="log-time">{time(event.ts)}</span>
                <span className="log-type">{event.type}</span>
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
