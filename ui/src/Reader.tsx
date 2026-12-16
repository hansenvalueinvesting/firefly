import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Markdown from "react-markdown";
import { api } from "./api";
import { BinIcon, FloatingTab, MoveIcon, PencilIcon, PlusIcon, TabButton } from "./FloatingTab";

interface FileView {
  path: string;
  content: string;
  /** Each [[link]] in the file → the memory it points to, or null if nothing matches. */
  links: Record<string, string | null>;
  /** The memories whose [[links]] lead here, lists left out. */
  linkedFrom?: string[];
  /** When firefly first saved this memory and when its text last changed. */
  dates?: { saved: string; changed: string };
}

/** A date as a person reads it, in their own time zone: "6 Dec 2026". */
const dayOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

const OPEN = "#open:";
const MISSING = "#missing";
/** The memory's skeleton: these can be changed but never deleted. */
const PERMANENT = new Set(["CORE.md", "peripheral/peripheral.md"]);
/** firefly asks agents to split a memory past this many words, and a folder's memory past the second. Kept in step with src/memory.ts. */
const LONG_WORDS = 400;
const LONG_INDEX_WORDS = 100;
/** A memory just made from a folder's tab opens ready to write in. */
const editOnOpen = new Set<string>();

type Mode = "write" | "split" | "preview";
const MODE_KEY = "firefly.editor.mode";
const savedMode = (): Mode => {
  const saved = localStorage.getItem(MODE_KEY);
  return saved === "write" || saved === "preview" ? saved : "split";
};

// ------------------------------------------------------------------- links

/** What a link to a memory or folder is matched on: its path without .md, or the folder's path. */
function linkKeys(nodes: string[]): Array<{ key: string; path: string }> {
  return nodes.flatMap((id) =>
    isFolderPath(id)
      ? [{ key: folderOfPath(id), path: id }, { key: id.replace(/\.md$/, ""), path: id }]
      : [{ key: id.replace(/\.md$/, ""), path: id }],
  );
}

/** The same rules as the server's resolveLink: a whole path, then a path's end; exact, then ignoring case. Never a guess. */
function resolveLocal(target: string, keys: Array<{ key: string; path: string }>): string | null {
  const wanted = target.trim().replace(/\.md$/, "");
  if (!wanted) return null;
  for (const fold of [(s: string) => s, (s: string) => s.toLowerCase()]) {
    const want = fold(wanted);
    const exact = [...new Set(keys.filter((k) => fold(k.key) === want).map((k) => k.path))];
    if (exact.length) return exact.length === 1 ? exact[0]! : null;
    const suffix = [...new Set(keys.filter((k) => fold(k.key).endsWith(`/${want}`)).map((k) => k.path))];
    if (suffix.length) return suffix.length === 1 ? suffix[0]! : null;
  }
  return null;
}

/** The shortest [[link]] text that leads to exactly this memory, as the server writes them. */
function shortName(path: string, keys: Array<{ key: string; path: string }>): string {
  const key = keys.find((k) => k.path === path)?.key ?? path.replace(/\.md$/, "");
  const parts = key.split("/");
  for (let take = 1; take <= parts.length; take++) {
    const candidate = parts.slice(parts.length - take).join("/");
    if (resolveLocal(candidate, keys) === path) return candidate;
  }
  return key;
}

/** Turn [[links]] into ordinary markdown links the reader can make clickable. Code is left alone. */
function withLinks(markdown: string, resolve: (target: string) => string | null): string {
  return markdown
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/\[\[([^\[\]\n]+?)\]\]/g, (_match, inner: string) => {
            const [rawTarget = "", alias] = inner.split("|");
            const target = (rawTarget.split("#")[0] ?? "").trim();
            const label = (alias ?? rawTarget).trim().replace(/([\[\]])/g, "\\$1");
            const resolved = resolve(target);
            return resolved ? `[${label}](${OPEN}${encodeURIComponent(resolved)})` : `[${label}](${MISSING})`;
          }),
    )
    .join("");
}

/** A memory rendered for reading, its [[links]] opening the memories they lead to. */
function MemoryView({ content, resolve, onOpen }: { content: string; resolve: (target: string) => string | null; onOpen: (path: string) => void }) {
  if (content.trim() === "") return <p className="empty">This memory is empty.</p>;
  return (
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
      {withLinks(content, resolve)}
    </Markdown>
  );
}

// ------------------------------------------------------------------ editor

/** Where the caret is inside a textarea, in pixels from its top left: a hidden copy of the text up to it is measured. */
function caretPoint(area: HTMLTextAreaElement, at: number): { x: number; y: number } {
  const style = getComputedStyle(area);
  const mirror = document.createElement("div");
  for (const prop of [
    "boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth",
    "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "fontFamily", "fontSize", "fontWeight",
    "lineHeight", "letterSpacing", "tabSize", "textIndent", "wordSpacing",
  ] as const) {
    mirror.style[prop] = style[prop];
  }
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.textContent = area.value.slice(0, at);
  const mark = document.createElement("span");
  mark.textContent = "​";
  mirror.appendChild(mark);
  document.body.appendChild(mirror);
  const point = { x: mark.offsetLeft - area.scrollLeft, y: mark.offsetTop - area.scrollTop + parseFloat(style.lineHeight || "18") };
  mirror.remove();
  return point;
}

/** The [[ being typed at the caret, if any: where its text starts, and the text so far. */
function openLink(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("[[");
  if (at === -1) return null;
  const query = before.slice(at + 2);
  if (/[\]\n|#]/.test(query) || query.length > 60) return null;
  return { start: at + 2, query };
}

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;

interface EditorProps {
  value: string;
  onChange: (value: string) => void;
  keys: Array<{ key: string; path: string }>;
  self: string;
  onSave: () => void;
  onEscape: () => void;
}

/**
 * The text of a memory, being written. Typing [[ offers the memories it could
 * link to; Enter in a list starts the next item; Tab indents.
 */
function Editor({ value, onChange, keys, self, onSave, onEscape }: EditorProps) {
  const area = useRef<HTMLTextAreaElement>(null);
  /** Where the caret should go once the text React is about to render is in place. */
  const pendingCaret = useRef<number | null>(null);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);

  // Writing starts where the memory ends.
  useLayoutEffect(() => {
    const el = area.current;
    if (el) {
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollTop = el.scrollHeight;
      setCaret(el.value.length);
    }
  }, []);

  useLayoutEffect(() => {
    if (pendingCaret.current !== null && area.current) {
      area.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  });

  const typing = openLink(value, caret);
  const suggestions = useMemo(() => {
    if (!typing || dismissed === typing.start) return [];
    const q = typing.query.trim().toLowerCase();
    return keys
      .filter((k, i, all) => k.path !== self && all.findIndex((o) => o.path === k.path) === i)
      .map((k) => ({ ...k, name: shortName(k.path, keys) }))
      .filter((k) => !q || k.key.toLowerCase().includes(q))
      .sort((a, b) => {
        const rank = (k: { name: string }) => (k.name.toLowerCase().startsWith(q) ? 0 : 1);
        return rank(a) - rank(b) || a.name.length - b.name.length || a.name.localeCompare(b.name);
      })
      .slice(0, 8);
  }, [typing?.start, typing?.query, dismissed, keys, self]);
  const showing = suggestions.length > 0;
  useEffect(() => setPick(0), [typing?.query]);

  const replace = (from: number, to: number, text: string, caretAt: number) => {
    pendingCaret.current = caretAt;
    setCaret(caretAt);
    onChange(value.slice(0, from) + text + value.slice(to));
  };

  const choose = (name: string) => {
    if (!typing) return;
    const end = caret;
    const closed = value.slice(end).startsWith("]]");
    const text = closed ? name : `${name}]]`;
    replace(typing.start, end, text, typing.start + name.length + 2);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      onSave();
      return;
    }
    if (showing) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setPick((p) => (p + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        choose(suggestions[pick]!.name);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(typing!.start);
        return;
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onEscape();
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (event.key === "Tab" && !event.shiftKey && start === end) {
      event.preventDefault();
      replace(start, end, "  ", start + 2);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && start === end) {
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      const line = value.slice(lineStart, start);
      const item = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s+)?(.*)$/.exec(line);
      if (!item) return;
      event.preventDefault();
      const [, indent = "", marker = "", gap = " ", box, rest = ""] = item;
      if (!rest.trim()) {
        // An empty item ends the list.
        replace(lineStart, start, "", lineStart);
        return;
      }
      const number = /^(\d+)([.)])$/.exec(marker);
      const next = number ? `${Number(number[1]) + 1}${number[2]}` : marker;
      const text = `\n${indent}${next}${gap}${box ? "[ ] " : ""}`;
      replace(start, end, text, start + text.length);
    }
  };

  const point = showing && area.current && typing ? caretPoint(area.current, typing.start - 2) : null;
  return (
    <div className="editor-wrap">
      <textarea
        ref={area}
        className="reader-edit"
        value={value}
        onChange={(event) => {
          setCaret(event.target.selectionStart);
          onChange(event.target.value);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        onBlur={() => setDismissed(typing?.start ?? null)}
        onFocus={() => setDismissed(null)}
        spellCheck={false}
        aria-label={`Edit ${self}`}
        autoFocus
      />
      {point && (
        <ul
          className="link-suggest"
          role="listbox"
          aria-label="Memories to link to"
          style={{ left: Math.max(4, point.x), top: point.y + 4 }}
        >
          {suggestions.map((s, i) => (
            <li
              key={s.path}
              role="option"
              aria-selected={i === pick}
              className={i === pick ? "picked" : undefined}
              onMouseDown={(event) => {
                event.preventDefault(); // keep the textarea's focus and caret
                choose(s.name);
              }}
              onMouseEnter={() => setPick(i)}
            >
              <span className="link-suggest-name">{s.name}</span>
              <span className="link-suggest-path">{s.path}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- tab

const errorOf = async (res: Response, fallback: string) => {
  try {
    return ((await res.json()) as { error?: string }).error ?? fallback;
  } catch {
    return fallback;
  }
};

/** What to call a memory in a tab's title: its file name, which for a folder's own memory is the folder's name. */
function titleOf(path: string): string {
  const parts = path.split("/");
  return (parts[parts.length - 1] ?? path).replace(/\.md$/, "");
}

/** The folder a path sits in ("" for the top). For a folder's own memory, that is the folder it stands for. */
function folderOfPath(path: string): string {
  return path.split("/").slice(0, -1).join("/");
}
/** A folder's own memory is named after it, inside it: "peripheral/people/people.md". */
function isFolderPath(path: string): boolean {
  const parts = path.split("/");
  return parts.length >= 2 && parts[parts.length - 1] === `${parts[parts.length - 2]}.md`;
}
/** A name a person can type for a memory: no slashes, no leading dot, no .md. */
const cleanName = (name: string) => name.trim().replace(/\.md$/, "");
const nameOk = (name: string) => name !== "" && !/[\\/]/.test(name) && !name.startsWith(".");

interface Props {
  path: string;
  /** Every node on the map, by path. Folders are their own memory. */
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
 * bin deletes it. A folder's tab does the same for the whole folder, and its
 * plus makes a new memory inside it.
 */
export function ReaderTab({ path, nodes, version, initial, raise, onOpen, onClose }: Props) {
  const [file, setFile] = useState<FileView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The text being edited, or null when just reading. */
  const [draft, setDraft] = useState<string | null>(null);
  /** The memory as it was when editing began, to notice a change made meanwhile by someone else. */
  const [base, setBase] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(savedMode);
  const [confirming, setConfirming] = useState(false);
  /** Where the memory or folder is being moved to, or null when not moving. */
  const [moving, setMoving] = useState<{ folder: string; name: string } | null>(null);
  /** The new memory being named in this folder, or null. */
  const [making, setMaking] = useState<{ name: string } | null>(null);
  /** Something waiting on a yes to throwing away unsaved changes. */
  const [discarding, setDiscarding] = useState<(() => void) | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(api(`/api/file?path=${encodeURIComponent(path)}`))
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const loaded = (await res.json()) as FileView;
          setFile(loaded);
          setError(null);
          if (editOnOpen.delete(loaded.path)) {
            setDraft(loaded.content);
            setBase(loaded.content);
          }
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

  const editing = draft !== null;
  const dirty = editing && file !== null && draft !== (base ?? file.content);
  /** Changed by someone else (an agent, another window) since editing began. */
  const stale = editing && file !== null && base !== null && file.content !== base;

  // Leaving the page with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Do this, but if it would lose unsaved changes, ask first. */
  const guarded = (action: () => void) => {
    if (dirty) setDiscarding(() => action);
    else action();
  };
  const stopEditing = () => {
    setDraft(null);
    setBase(null);
    setDiscarding(null);
  };
  const resetBars = () => {
    setConfirming(false);
    setMoving(null);
    setMaking(null);
    setProblem(null);
  };

  const keys = useMemo(() => linkKeys(nodes), [nodes]);
  const resolveDraft = (target: string) => resolveLocal(target, keys);
  const resolveSaved = (target: string) => (file && target in file.links ? file.links[target]! : resolveLocal(target, keys));

  const save = async () => {
    if (draft === null || !file || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(api("/api/file"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: file.path, content: draft }),
      });
      if (res.ok) stopEditing(); // the tab reloads through the change event
      else setProblem(await errorOf(res, "The change could not be saved."));
    } catch {
      setProblem("firefly is not reachable.");
    } finally {
      setBusy(false);
    }
  };

  // A folder's tab shows its own memory, and stands for the folder with everything in it.
  const isFolder = isFolderPath(path);
  const ownFolder = isFolder ? folderOfPath(path) : "";
  const inside = isFolder ? nodes.filter((id) => id.startsWith(`${ownFolder}/`) && id !== path).length : 0;
  const thing = isFolder ? "folder" : "memory";
  /** Folders this could be moved into. A folder cannot go inside itself. */
  const places = nodes
    .filter((id) => isFolderPath(id))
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

  const moveName = moving ? cleanName(moving.name) : "";
  const moveTarget = moving ? `${moving.folder ? `${moving.folder}/` : ""}${moveName}` : "";
  const moveReady = moving !== null && nameOk(moveName) && (moving.folder !== currentPlace || moveName !== currentName);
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

  const newName = making ? cleanName(making.name) : "";
  const newPath = `${ownFolder}/${newName}.md`;
  const makeReady = making !== null && nameOk(newName) && !nodes.includes(newPath);
  const make = async () => {
    if (!making || !makeReady) return;
    setBusy(true);
    setProblem(null);
    try {
      const title = newName.replace(/[-_]+/g, " ");
      const res = await fetch(api("/api/file"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: newPath, content: `# ${title[0]!.toUpperCase()}${title.slice(1)}\n\n` }),
      });
      if (res.ok) {
        const { path: made } = (await res.json()) as { path: string };
        setMaking(null);
        editOnOpen.add(made);
        onOpen(made);
      } else setProblem(await errorOf(res, "The memory could not be made."));
    } catch {
      setProblem("firefly is not reachable.");
    } finally {
      setBusy(false);
    }
  };

  const chooseMode = (next: Mode) => {
    setMode(next);
    localStorage.setItem(MODE_KEY, next);
  };

  const actions = file && (
    <>
      {isFolder && (
        <TabButton
          label="New memory in this folder"
          active={making !== null}
          onClick={() =>
            guarded(() => {
              stopEditing();
              resetBars();
              setMaking((m) => (m ? null : { name: "" }));
            })
          }
        >
          <PlusIcon />
        </TabButton>
      )}
      <TabButton
        label={editing ? "Stop editing" : `Edit this ${isFolder ? "folder's memory" : "memory"}`}
        active={editing}
        onClick={() =>
          guarded(() => {
            resetBars();
            if (editing) stopEditing();
            else {
              setDraft(file.content);
              setBase(file.content);
            }
          })
        }
      >
        <PencilIcon />
      </TabButton>
      <TabButton
        label={
          PERMANENT.has(file.path)
            ? file.path === "peripheral/peripheral.md"
              ? "The peripheral folder holds all other memories, so it stays where it is."
              : `${file.path} is loaded in every session, so it stays where it is.`
            : `Move or rename this ${thing}`
        }
        active={moving !== null}
        disabled={PERMANENT.has(file.path)}
        onClick={() =>
          guarded(() => {
            stopEditing();
            resetBars();
            setMoving((m) => (m ? null : { folder: currentPlace, name: currentName }));
          })
        }
      >
        <MoveIcon />
      </TabButton>
      <TabButton
        label={
          PERMANENT.has(file.path)
            ? file.path === "peripheral/peripheral.md"
              ? "The peripheral folder holds all other memories, so it cannot be deleted. You can edit it."
              : `${file.path} is loaded in every session, so it cannot be deleted. You can edit it.`
            : isFolder
              ? "Delete this folder and everything in it"
              : "Delete this memory"
        }
        active={confirming}
        danger
        disabled={PERMANENT.has(file.path)}
        onClick={() =>
          guarded(() => {
            stopEditing();
            const was = confirming;
            resetBars();
            setConfirming(!was);
          })
        }
      >
        <BinIcon />
      </TabButton>
    </>
  );

  const limit = isFolder ? LONG_INDEX_WORDS : LONG_WORDS;
  const count = draft !== null ? wordsIn(draft) : 0;
  const preview = draft !== null && (mode === "split" || mode === "preview");
  const writing = draft !== null && mode !== "preview";

  return (
    <FloatingTab
      title={titleOf(path)}
      extra={dirty ? `${path} · unsaved` : path}
      initial={initial}
      actions={actions}
      collapsible={false}
      raise={raise}
      onClose={() => guarded(onClose)}
    >
      {error ? (
        <p className="empty">{error}</p>
      ) : !file ? null : (
        <article
          className={`reader${editing ? " editing" : ""}`}
          onKeyDown={(event) => {
            // Save from anywhere in the tab, the preview included.
            if (editing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              void save();
            }
          }}
        >
          {discarding && (
            <div className="reader-bar">
              <span className="reader-ask">Throw away your unsaved changes?</span>
              <button
                type="button"
                className="mini danger"
                onClick={() => {
                  const next = discarding;
                  stopEditing();
                  next();
                }}
              >
                Discard
              </button>
              <button type="button" className="mini" onClick={() => setDiscarding(null)}>
                Keep editing
              </button>
            </div>
          )}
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
                  if (event.key === "Escape") setMoving(null);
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
              <span className="reader-hint">Links to it elsewhere are updated.</span>
            </div>
          )}
          {making && (
            <div className="reader-bar reader-move">
              <span className="reader-ask">New memory</span>
              <input
                className="mini-field"
                value={making.name}
                placeholder="name"
                onChange={(event) => setMaking({ ...making, name: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void make();
                  if (event.key === "Escape") setMaking(null);
                }}
                disabled={busy}
                spellCheck={false}
                autoFocus
                aria-label="Name of the new memory"
              />
              <button type="button" className="mini primary" onClick={make} disabled={busy || !makeReady}>
                {busy ? "Making…" : "Make"}
              </button>
              <button type="button" className="mini" onClick={() => setMaking(null)} disabled={busy}>
                Cancel
              </button>
              {nodes.includes(newPath) && <span className="reader-hint">There is already a memory with that name here.</span>}
            </div>
          )}
          {editing && (
            <div className="reader-bar editor-bar">
              <div className="segmented" role="group" aria-label="How to show the memory while editing">
                {(["write", "split", "preview"] as const).map((m) => (
                  <button key={m} type="button" className={mode === m ? "on" : undefined} aria-pressed={mode === m} onClick={() => chooseMode(m)}>
                    {m === "write" ? "Write" : m === "split" ? "Split" : "Preview"}
                  </button>
                ))}
              </div>
              <span
                className={`word-count${count > limit ? " over" : ""}`}
                title={`firefly asks agents to split ${isFolder ? "a folder's list" : "a memory"} past ${limit} words.`}
              >
                {count} / {limit} words
              </span>
              <button type="button" className="mini primary" onClick={save} disabled={busy || !dirty} title="Save (⌘S)">
                {busy ? "Saving…" : "Save"}
              </button>
              <button type="button" className="mini" onClick={() => guarded(stopEditing)} disabled={busy} title="Cancel (Esc)">
                Cancel
              </button>
            </div>
          )}
          {stale && (
            <div className="reader-bar reader-stale">
              <span className="reader-ask">Changed elsewhere since you started editing.</span>
              <button
                type="button"
                className="mini"
                onClick={() => {
                  setDraft(file.content);
                  setBase(file.content);
                }}
              >
                Load the new version
              </button>
              <button type="button" className="mini" onClick={() => setBase(file.content)} title="Saving will replace the other change.">
                Keep mine
              </button>
            </div>
          )}
          {problem && <p className="reader-problem">{problem}</p>}

          {draft !== null ? (
            <div className={`editor ${mode}`}>
              {writing && (
                <Editor
                  value={draft}
                  onChange={setDraft}
                  keys={keys}
                  self={file.path}
                  onSave={() => void save()}
                  onEscape={() => guarded(stopEditing)}
                />
              )}
              {preview && (
                <div className="editor-preview" aria-label="Preview">
                  <MemoryView content={draft} resolve={resolveDraft} onOpen={onOpen} />
                </div>
              )}
            </div>
          ) : (
            <>
              <MemoryView content={file.content} resolve={resolveSaved} onOpen={onOpen} />
              {file.dates && (
                <p className="reader-dates" title={`Saved ${new Date(file.dates.saved).toLocaleString()}. Last changed ${new Date(file.dates.changed).toLocaleString()}.`}>
                  Saved {dayOf(file.dates.saved)}
                  {dayOf(file.dates.changed) !== dayOf(file.dates.saved) && <> · Last changed {dayOf(file.dates.changed)}</>}
                </p>
              )}
              {file.linkedFrom && file.linkedFrom.length > 0 && (
                <footer className="reader-backlinks">
                  <span className="reader-backlinks-title">Linked from</span>
                  {file.linkedFrom.map((from) => (
                    <a
                      key={from}
                      href={`${OPEN}${encodeURIComponent(from)}`}
                      className="wikilink"
                      title={from}
                      onClick={(event) => {
                        event.preventDefault();
                        onOpen(from);
                      }}
                    >
                      {titleOf(from)}
                    </a>
                  ))}
                </footer>
              )}
            </>
          )}
        </article>
      )}
    </FloatingTab>
  );
}
