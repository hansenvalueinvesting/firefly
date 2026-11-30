import { useEffect, useState } from "react";
import { timeOf } from "./ActivityLog";
import { api } from "./api";

interface Change {
  id: string;
  ts: string;
  /** Who made it: an agent session's label, or "you (on the map)". */
  by: string;
  /** In a few words, e.g. "modify peripheral/example_memory.md". */
  what: string;
  files: Array<{ path: string; was: "created" | "changed" | "removed" }>;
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
      "The firefly that is running is older than this page, so it cannot do this yet. Restart it (Ctrl+C in its terminal, then npm start) and try again.",
    );
  }
}

const AFTER: Record<Change["files"][number]["was"], string> = {
  changed: "goes back to how it was",
  removed: "comes back",
  created: "is taken away again",
};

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
  /** Open a memory in a reader tab. */
  onOpen: (path: string) => void;
  /** Hears how many changes can be rewound, for the tab's header. */
  onCount?: (count: number) => void;
}

/** The last few changes made to this memory, newest first, each with a way back to before it. */
export function Rewind({ version, onOpen, onCount }: Props) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [kept, setKept] = useState(5);
  /** The change being asked about before it is taken back. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    fetch(api("/api/rewind"))
      .then((res) => answer<{ kept?: number; changes?: Change[] }>(res))
      .then((data) => {
        if (!current) return;
        setChanges(data.changes ?? []);
        if (data.kept) setKept(data.kept);
        onCount?.(data.changes?.length ?? 0);
        // The list moved under an open question: ask again rather than guess.
        setConfirming((id) => (id && data.changes?.some((c) => c.id === id) ? id : null));
      })
      .catch((err: unknown) => {
        if (current) setProblem(err instanceof Error ? err.message : String(err));
      });
    return () => {
      current = false;
    };
  }, [version, onCount]);

  const rewind = async (id: string) => {
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(api("/api/rewind"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await answer<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error ?? "firefly could not rewind.");
      setConfirming(null);
      // The list reloads by itself: the rewind is a change to the memory like any other.
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="connect rewind">
      <p className="small">
        firefly keeps the last {kept} changes made to this memory, by an agent or by you, with each file as it was
        before. Rewinding to a change takes back it and every change after it.
      </p>

      {changes !== null && changes.length === 0 && <p className="empty">Nothing to rewind yet.</p>}

      <ol className="rewind-list">
        {(changes ?? []).map((change, i) => {
          const steps = i + 1;
          return (
            <li key={change.id} className={confirming !== null && i <= (changes ?? []).findIndex((c) => c.id === confirming) ? "going" : undefined}>
              <div className="rewind-row">
                <span className="rewind-what">{change.what}</span>
                <button
                  type="button"
                  className="mini"
                  onClick={() => {
                    setProblem(null);
                    setConfirming((current) => (current === change.id ? null : change.id));
                  }}
                  aria-expanded={confirming === change.id}
                >
                  Rewind
                </button>
                <span className="rewind-meta">
                  {timeOf(change.ts)} · {change.by}
                </span>
                <ul className="rewind-files">
                  {change.files.map((file) => (
                    <li key={file.path}>
                      {file.was === "removed" ? (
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
              {confirming === change.id && (
                <div className="firefly-confirm">
                  <span className="reader-ask">
                    {steps === 1
                      ? "Take back this change?"
                      : `Take back this change and the ${steps - 1 === 1 ? "one" : steps - 1} after it?`}{" "}
                    {steps === 1 && change.files.length === 1
                      ? `${change.files[0]!.path} ${AFTER[change.files[0]!.was]}.`
                      : "Every file they touched goes back to how it was."}{" "}
                    A rewind cannot be undone.
                  </span>
                  <button type="button" className="mini primary" onClick={() => rewind(change.id)} disabled={busy}>
                    {busy ? "Rewinding…" : steps === 1 ? "Rewind" : `Rewind ${steps} changes`}
                  </button>
                  <button type="button" className="mini" onClick={() => setConfirming(null)} disabled={busy}>
                    Keep
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {problem && (
        <p className="small firefly-error" role="alert">
          {problem}
        </p>
      )}
      <p className="small">Changes made to the files outside firefly are not kept here.</p>
    </div>
  );
}
