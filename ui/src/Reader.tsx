import { useEffect, useState } from "react";
import Markdown from "react-markdown";

interface FileView {
  path: string;
  content: string;
  /** Each [[link]] in the file → the memory it points to, or null if nothing matches. */
  links: Record<string, string | null>;
}

const OPEN = "#open:";
const MISSING = "#missing";
/** Loaded in every session, so they can be changed but never deleted. */
const PERMANENT = new Set(["INDEX.md", "CORE.md"]);

/** Turn [[links]] into ordinary markdown links the reader can make clickable. Code is left alone. */
function withLinks(markdown: string, links: FileView["links"]): string {
  return markdown
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/\[\[([^\[\]\n]+?)\]\]/g, (_match, inner: string) => {
            const [rawTarget = "", alias] = inner.split("|");
            const target = (rawTarget.split("#")[0] ?? "").trim();
            const label = (alias ?? rawTarget).trim().replace(/([\[\]])/g, "\\$1");
            const resolved = links[target];
            return resolved ? `[${label}](${OPEN}${encodeURIComponent(resolved)})` : `[${label}](${MISSING})`;
          }),
    )
    .join("");
}

const errorOf = async (res: Response, fallback: string) => {
  try {
    return ((await res.json()) as { error?: string }).error ?? fallback;
  } catch {
    return fallback;
  }
};

interface Props {
  path: string | null;
  /** Changes whenever the memory may have changed, so the reader reloads. */
  version: number;
  onOpen: (path: string) => void;
  /** Called after this memory has been deleted from here. */
  onDeleted: (path: string) => void;
}

export function Reader({ path, version, onOpen, onDeleted }: Props) {
  const [file, setFile] = useState<FileView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The text being edited, or null when just reading. */
  const [draft, setDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // A different memory: leave any edit or pending delete behind.
  useEffect(() => {
    setDraft(null);
    setConfirming(false);
    setProblem(null);
  }, [path]);

  useEffect(() => {
    if (!path) {
      setFile(null);
      setError(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/file?path=${encodeURIComponent(path)}`)
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          setFile((await res.json()) as FileView);
          setError(null);
        } else {
          setFile(null);
          setError(await errorOf(res, "This memory could not be read."));
        }
      })
      .catch(() => {
        if (!cancelled) setError("Firefly is not reachable.");
      });
    return () => {
      cancelled = true;
    };
  }, [path, version]);

  if (!path) return <p className="empty">Click a node on the map, or an entry in the activity log, to read it here.</p>;
  if (error) return <p className="empty">{error}</p>;
  if (!file) return null;

  const save = async () => {
    if (draft === null) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/file", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: file.path, content: draft }),
      });
      if (res.ok) setDraft(null); // the reader reloads through the change event
      else setProblem(await errorOf(res, "The change could not be saved."));
    } catch {
      setProblem("Firefly is not reachable.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/file?path=${encodeURIComponent(file.path)}`, { method: "DELETE" });
      if (res.ok) onDeleted(file.path);
      else {
        setProblem(await errorOf(res, "This memory could not be deleted."));
        setConfirming(false);
      }
    } catch {
      setProblem("Firefly is not reachable.");
    } finally {
      setBusy(false);
    }
  };

  const editing = draft !== null;

  return (
    <article className="reader">
      <div className="reader-bar">
        <p className="reader-path">{file.path}</p>
        {editing ? (
          <>
            <button type="button" className="mini primary" onClick={save} disabled={busy || draft === file.content}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className="mini" onClick={() => setDraft(null)} disabled={busy}>
              Cancel
            </button>
          </>
        ) : confirming ? (
          <>
            <span className="reader-ask">Delete this memory?</span>
            <button type="button" className="mini danger" onClick={remove} disabled={busy}>
              {busy ? "Deleting…" : "Delete"}
            </button>
            <button type="button" className="mini" onClick={() => setConfirming(false)} disabled={busy}>
              Keep
            </button>
          </>
        ) : (
          <>
            <button type="button" className="mini" onClick={() => setDraft(file.content)}>
              Edit
            </button>
            {!PERMANENT.has(file.path) && (
              <button type="button" className="mini" onClick={() => setConfirming(true)}>
                Delete
              </button>
            )}
          </>
        )}
      </div>
      {problem && <p className="reader-problem">{problem}</p>}

      {editing ? (
        <textarea
          className="reader-edit"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          aria-label={`Edit ${file.path}`}
          autoFocus
        />
      ) : file.content.trim() === "" ? (
        <p className="empty">This memory is empty.</p>
      ) : (
        <Markdown
          urlTransform={(url) => url}
          components={{
            a({ href, children }) {
              if (href?.startsWith(OPEN)) {
                const target = decodeURIComponent(href.slice(OPEN.length));
                return (
                  <a
                    href={href}
                    className="wikilink"
                    title={target}
                    onClick={(event) => {
                      event.preventDefault();
                      onOpen(target);
                    }}
                  >
                    {children}
                  </a>
                );
              }
              if (href === MISSING) {
                return (
                  <span className="wikilink missing" title="Nothing in memory matches this link">
                    {children}
                  </span>
                );
              }
              return (
                <a href={href} target="_blank" rel="noreferrer noopener">
                  {children}
                </a>
              );
            },
          }}
        >
          {withLinks(file.content, file.links)}
        </Markdown>
      )}
    </article>
  );
}
