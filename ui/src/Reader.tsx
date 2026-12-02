import { useEffect, useState } from "react";
import Markdown from "react-markdown";
import { api } from "./api";
import { BinIcon, FloatingTab, MoveIcon, PencilIcon, TabButton } from "./FloatingTab";

interface FileView {
  path: string;
  content: string;
  /** Each [[link]] in the file → the memory it points to, or null if nothing matches. */
  links: Record<string, string | null>;
}

const OPEN = "#open:";
const MISSING = "#missing";
/** The memory's skeleton: these can be changed but never deleted. */
const PERMANENT = new Set(["INDEX.md", "CORE.md", "peripheral/INDEX.md"]);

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

/** What to call a memory in a tab's title: the file name, or the folder's name for an INDEX. */
function titleOf(path: string): string {
  const parts = path.split("/");
  const name = parts[parts.length - 1] ?? path;
  if (name === "INDEX.md" && parts.length > 1) return parts[parts.length - 2]!;
  return name.replace(/\.md$/, "");
}

/** The folder a path sits in ("" for the top), and the folder an INDEX.md stands for. */
const folderOfPath = (path: string) => path.split("/").slice(0, -1).join("/");
const isFolderPath = (path: string) => path.endsWith("/INDEX.md");

interface Props {
  path: string;
  /** Every node on the map, by path. Folders are their INDEX.md. */
  nodes: string[];
  /** Changes whenever the memory may have changed, so the tab reloads. */
  version: number;
  initial: { x: number; y: number; w: number; h: number };
  /** Changes when this tab should come to the front. */
  raise: number;
  /** Open another memory (a [[link]] was clicked). */
  onOpen: (path: string) => void;
  onClose: () => void;
}

/**
 * One memory in its own floating tab. Opened by clicking a node, closed with
 * the ✕. The pencil edits the memory, the arrow moves or renames it, and the
 * bin deletes it. A folder's tab does the same for the whole folder.
 */
export function ReaderTab({ path, nodes, version, initial, raise, onOpen, onClose }: Props) {
  const [file, setFile] = useState<FileView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The text being edited, or null when just reading. */
  const [draft, setDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  /** Where the memory or folder is being moved to, or null when not moving. */
  const [moving, setMoving] = useState<{ folder: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(api(`/api/file?path=${encodeURIComponent(path)}`))
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          setFile((await res.json()) as FileView);
          setError(null);
        } else if (res.status === 404 && file) {
          // It was here and now is not: something deleted it. An open tab on nothing helps nobody.
          onClose();
        } else {
          setFile(null);
          setError(await errorOf(res, "This memory could not be read."));
        }
      })
      .catch(() => {
        if (!cancelled) setError("firefly is not reachable.");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, version]);

  const save = async () => {
    if (draft === null || !file) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(api("/api/file"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: file.path, content: draft }),
      });
      if (res.ok) setDraft(null); // the tab reloads through the change event
      else setProblem(await errorOf(res, "The change could not be saved."));
    } catch {
      setProblem("firefly is not reachable.");
    } finally {
      setBusy(false);
    }
  };

  // A folder's tab shows its INDEX.md, and stands for the folder with everything in it.
  const isFolder = isFolderPath(path);
  const ownFolder = isFolder ? folderOfPath(path) : "";
  const inside = isFolder ? nodes.filter((id) => id.startsWith(`${ownFolder}/`) && id !== path).length : 0;
  const thing = isFolder ? "folder" : "memory";
  /** Folders this could be moved into. A folder cannot go inside itself. */
  const places = nodes
    .filter((id) => id === "INDEX.md" || id.endsWith("/INDEX.md"))
    .map((id) => folderOfPath(id))
    .filter((folder) => !isFolder || (folder !== ownFolder && !folder.startsWith(`${ownFolder}/`)))
    .sort();
  const currentName = isFolder ? (ownFolder.split("/").pop() ?? "") : (path.split("/").pop() ?? "").replace(/\.md$/, "");
  const currentPlace = folderOfPath(isFolder ? ownFolder : path);

  const remove = async () => {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(api(`/api/${isFolder ? "folder" : "file"}?path=${encodeURIComponent(file.path)}`), {
        method: "DELETE",
      });
      if (res.ok) onClose();
      else {
        setProblem(await errorOf(res, `This ${thing} could not be deleted.`));
        setConfirming(false);
      }
    } catch {
      setProblem("firefly is not reachable.");
    } finally {
      setBusy(false);
    }
  };

  const moveName = moving ? moving.name.trim().replace(/\.md$/, "") : "";
  const moveTarget = moving ? `${moving.folder ? `${moving.folder}/` : ""}${moveName}` : "";
  const moveReady = moving !== null && moveName !== "" && !/[\\/]/.test(moveName) && !moveName.startsWith(".") &&
    (moving.folder !== currentPlace || moveName !== currentName);
  const move = async () => {
    if (!file || !moving || !moveReady) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(api("/api/move"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: file.path, to: isFolder ? moveTarget : `${moveTarget}.md` }),
      });
      if (res.ok) {
        const { to } = (await res.json()) as { to: string };
        onClose();
        onOpen(to); // the same memory, at its new place
      } else setProblem(await errorOf(res, `This ${thing} could not be moved.`));
    } catch {
      setProblem("firefly is not reachable.");
    } finally {
      setBusy(false);
    }
  };

  const editing = draft !== null;
  const actions = file && (
    <>
      <TabButton
        label={editing ? "Stop editing" : "Edit this memory"}
        active={editing}
        onClick={() => {
          setConfirming(false);
          setMoving(null);
          setProblem(null);
          setDraft(editing ? null : file.content);
        }}
      >
        <PencilIcon />
      </TabButton>
      <TabButton
        label={
          PERMANENT.has(file.path)
            ? file.path === "peripheral/INDEX.md"
              ? "The peripheral folder holds all other memories, so it stays where it is."
              : `${file.path} is loaded in every session, so it stays where it is.`
            : `Move or rename this ${thing}`
        }
        active={moving !== null}
        disabled={PERMANENT.has(file.path)}
        onClick={() => {
          setDraft(null);
          setConfirming(false);
          setProblem(null);
          setMoving((m) => (m ? null : { folder: currentPlace, name: currentName }));
        }}
      >
        <MoveIcon />
      </TabButton>
      <TabButton
        label={
          PERMANENT.has(file.path)
            ? file.path === "peripheral/INDEX.md"
              ? "The peripheral folder holds all other memories, so it cannot be deleted. You can edit it."
              : `${file.path} is loaded in every session, so it cannot be deleted. You can edit it.`
            : isFolder
              ? "Delete this folder and everything in it"
              : "Delete this memory"
        }
        active={confirming}
        danger
        disabled={PERMANENT.has(file.path)}
        onClick={() => {
          setDraft(null);
          setMoving(null);
          setProblem(null);
          setConfirming((v) => !v);
        }}
      >
        <BinIcon />
      </TabButton>
    </>
  );

  return (
    <FloatingTab
      title={titleOf(path)}
      extra={path}
      initial={initial}
      actions={actions}
      collapsible={false}
      raise={raise}
      onClose={onClose}
    >
      {error ? (
        <p className="empty">{error}</p>
      ) : !file ? null : (
        <article className="reader">
          {confirming && (
            <div className="reader-bar">
              <span className="reader-ask">
                {isFolder
                  ? inside === 0
                    ? "Delete this folder?"
                    : `Delete this folder and the ${inside} ${inside === 1 ? "item" : "items"} in it?`
                  : "Delete this memory?"}
              </span>
              <button type="button" className="mini danger" onClick={remove} disabled={busy}>
                {busy ? "Deleting…" : "Delete"}
              </button>
              <button type="button" className="mini" onClick={() => setConfirming(false)} disabled={busy}>
                Keep
              </button>
            </div>
          )}
          {moving && (
            <div className="reader-bar reader-move">
              <span className="reader-ask">Move to</span>
              <select
                className="mini-field"
                value={moving.folder}
                onChange={(event) => setMoving({ ...moving, folder: event.target.value })}
                disabled={busy}
                aria-label="Folder to move it into"
              >
                {places.map((folder) => (
                  <option key={folder} value={folder}>
                    {folder === "" ? "(top)" : folder}
                  </option>
                ))}
              </select>
              <input
                className="mini-field"
                value={moving.name}
                onChange={(event) => setMoving({ ...moving, name: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void move();
                }}
                disabled={busy}
                spellCheck={false}
                aria-label={`Name of the ${thing}`}
              />
              <button type="button" className="mini primary" onClick={move} disabled={busy || !moveReady}>
                {busy ? "Moving…" : "Move"}
              </button>
              <button type="button" className="mini" onClick={() => setMoving(null)} disabled={busy}>
                Cancel
              </button>
            </div>
          )}
          {editing && (
            <div className="reader-bar">
              <span className="reader-ask">Editing</span>
              <button type="button" className="mini primary" onClick={save} disabled={busy || draft === file.content}>
                {busy ? "Saving…" : "Save"}
              </button>
              <button type="button" className="mini" onClick={() => setDraft(null)} disabled={busy}>
                Cancel
              </button>
            </div>
          )}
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
      )}
    </FloatingTab>
  );
}
