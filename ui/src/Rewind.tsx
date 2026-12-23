import { useEffect, useState } from "react";
import { ICONS, ToolIcon, sessionLabel, tagColor, timeOf } from "./ActivityLog";
import { api, type SessionSummary } from "./api";

interface Change {
  id: string;
  ts: string;
  /** Who made it: an agent session's label, or "you (on the map)". */
  by: string;
  /** What was done, as the activity log names it, e.g. "remember peripheral/example_memory.md (added to)". */
  what: string;
  /** What a remember saved or a forget took out, shortened. */
  text?: string;
  files: Array<{ path: string; was: "created" | "changed" | "removed" }>;
  /** Set while the change is undone: the undo to undo to have it back. */
  undoneBy?: string;
}

/**
 * firefly's answer to a request. The map is read from disk each time the page
 * loads, so it can be newer than a firefly that has not been restarted.
 */
async function answer<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new Error(
      "The firefly that is running is older than this page, so it cannot do this yet. Quit firefly, open it again and try again.",
    );
  }
}

export const RewindIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M2.2 2.4v2.7h2.7M2.4 5.1a4 4 0 1 1 .5 3.1"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

interface Props {
  /** Changes whenever the memory does, so the list is read again. */
  version: number;
  /** For the colour each session has in the activity log. */
  sessions: SessionSummary[];
  /** Open a memory in a reader tab. */
  onOpen: (path: string) => void;
  /** Hears how many changes can be rewound, for the tab's header. */
  onCount?: (count: number) => void;
}

const YOU = "you (on the map)";
const TOOLS = ["remember", "forget", "dream"] as const;

/** What a change is called, its mark, and the rest of its line, as in the activity log. */
function shown(change: Change) {
  const [first = "", ...rest] = change.what.split(" ");
  // Kept before 0.5.29, when an agent's call was named for what it did to the file.
  const older: Record<string, string> =
    change.by === YOU ? { write: "new", modify: "edit" } : { write: "remember", modify: "change", delete: "forget" };
  const name = older[first] ?? first;
  const tool = TOOLS.find((each) => each === name);
  const type = name === "new" ? "write" : name === "edit" || name === "change" ? "modify" : name;
  return {
    name,
    where: rest.join(" ").replace(/^\((\d+ changes?)\)$/, "$1"),
    kind: tool ?? type,
    icon: tool ? <ToolIcon tool={tool} /> : ICONS[type as keyof typeof ICONS],
  };
}

/** How many changes are listed at first, and how many more each time older ones are asked for. */
const PAGE = 50;

/** The changes made to this memory in the last two weeks, newest first, each with its own undo. */
export function Rewind({ version, sessions, onOpen, onCount }: Props) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [days, setDays] = useState(14);
  /** How many changes there are in all, and how many are asked for. */
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  /** The changes opened to show what they did. */
  const [open, setOpen] = useState<Set<string>>(new Set());
  /** The change being undone or put back. */
  const [busy, setBusy] = useState<string | null>(null);
  /** What went wrong, and at which change (none when the list itself could not be read). */
  const [problem, setProblem] = useState<{ at?: string; text: string } | null>(null);

  useEffect(() => {
    let current = true;
    fetch(api(`/api/rewind?limit=${limit}`))
      .then((res) => answer<{ days?: number; total?: number; changes?: Change[] }>(res))
      .then((data) => {
        if (!current) return;
        setChanges(data.changes ?? []);
        if (data.days) setDays(data.days);
        const all = data.total ?? data.changes?.length ?? 0;
        setTotal(all);
        onCount?.(all);
      })
      .catch((err: unknown) => {
        if (current) setProblem({ text: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      current = false;
    };
  }, [version, limit, onCount]);

  /** Undo this change alone, or put it back when it is undone. */
  const toggle = async (change: Change) => {
    setBusy(change.id);
    setProblem(null);
    try {
      const res = await fetch(api("/api/rewind"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: change.undoneBy ?? change.id }),
      });
      const data = await answer<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error ?? "firefly could not undo it.");
      // The list reloads by itself: an undo is a change to the memory like any other.
    } catch (err) {
      setProblem({ at: change.id, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const colours = new Map(sessions.map((each) => [sessionLabel(each.client, each.id), tagColor(each.id)]));
  const flip = (id: string) =>
    setOpen((was) => {
      const now = new Set(was);
      if (!now.delete(id)) now.add(id);
      return now;
    });

  return (
    <div className="connect rewind">
      <p className="small">
        Every remember, forget and dream of the last {days} days, and every change you made on the map. Undo takes back that change
        alone and leaves the others as they are.
      </p>

      {changes !== null && changes.length === 0 && <p className="empty">Nothing to undo yet.</p>}

      <ol className="log-list rewind-log">
        {(changes ?? []).map((change) => {
          const { name, where, kind, icon } = shown(change);
          const expanded = open.has(change.id);
          return (
            <li key={change.id} className={change.undoneBy ? "undone" : undefined}>
              <div className="rewind-line">
                <button type="button" className="log-row" aria-expanded={expanded} onClick={() => flip(change.id)}>
                  <span className={`log-icon ${kind}`} aria-hidden="true">
                    {icon}
                  </span>
                  <span className="log-meta">
                    <span className="log-time">{timeOf(change.ts)}</span>
                    <span className="log-type">
                      {name}
                    </span>
                    {change.by === YOU ? (
                      <span className="log-who you">you</span>
                    ) : (
                      <span className="log-who" style={{ color: colours.get(change.by) }}>
                        {change.by}
                      </span>
                    )}
                  </span>
                  <span className="log-path">{where}</span>
                  <span className="log-more">{expanded ? "Hide details" : "Show details"}</span>
                </button>
                <button
                  type="button"
                  className="mini"
                  onClick={() => toggle(change)}
                  disabled={busy !== null}
                  aria-label={`${change.undoneBy ? "Redo" : "Undo"}: ${name} ${where}`}
                >
                  {change.undoneBy ? "Redo" : "Undo"}
                </button>
              </div>
              {problem?.at === change.id && (
                <p className="small firefly-error" role="alert">
                  {problem.text}
                </p>
              )}
              {expanded && (
                <div className="thinking">
                  {change.text && (
                    <>
                      <p className="thinking-why">{name === "forget" ? "Taken out:" : "Saved:"}</p>
                      <blockquote className="log-text">{change.text}</blockquote>
                    </>
                  )}
                  <p className="thinking-why">Files:</p>
                  <ul className="rewind-files">
                    {change.files.map((file) => (
                      <li key={file.path}>
                        {(file.was === "removed") !== Boolean(change.undoneBy) && file.was !== "changed" ? (
                          <span className="rewind-path">{file.path}</span>
                        ) : (
                          <button type="button" className="rewind-path" onClick={() => onOpen(file.path)}>
                            {file.path}
                          </button>
                        )}{" "}
                        {file.was}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {changes !== null && total > changes.length && (
        <button type="button" className="mini" onClick={() => setLimit((n) => n + PAGE)}>
          Show older ({total - changes.length})
        </button>
      )}

      {problem && !problem.at && (
        <p className="small firefly-error" role="alert">
          {problem.text}
        </p>
      )}
      <p className="small">Changes made to the files outside firefly are not kept here.</p>
    </div>
  );
}
