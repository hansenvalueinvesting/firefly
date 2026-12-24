import { useEffect, useRef, useState } from "react";
import { api } from "./api";

interface Listed {
  path: string;
  title: string;
}

/** How long typing has to pause before it searches, in milliseconds. */
const PAUSE_MS = 120;
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);

interface Props {
  /** Changes when the memory does, so an open list stays right. */
  version: number;
  onOpen: (path: string) => void;
}

/** The search bar at the top of the map: type, and the memories that match are listed by name and path. */
export function Search({ version, onOpen }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  /** What was found, or null before the first answer to a search. */
  const [results, setResults] = useState<Listed[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const asked = query.trim();

  useEffect(() => {
    if (!asked) {
      setResults(null);
      setFailed(false);
      return;
    }
    if (!open) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(api(`/api/search?q=${encodeURIComponent(asked)}`), { signal: stop.signal });
        if (!res.ok) throw new Error(String(res.status));
        const found = ((await res.json()) as { results: Listed[] }).results;
        if (stop.signal.aborted) return;
        setResults(found);
        setFailed(false);
      } catch {
        if (stop.signal.aborted) return;
        setResults(null);
        setFailed(true);
      }
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [asked, open, version]);

  // New words start again from the best match.
  useEffect(() => setActive(0), [asked]);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || event.shiftKey || event.altKey || !(MAC ? event.metaKey : event.ctrlKey)) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
      setOpen(true);
    };
    // The map swallows clicks, so the bar would not lose focus by itself.
    const onPress = (event: PointerEvent) => {
      if (box.current?.contains(event.target as Node)) return;
      setOpen(false);
      input.current?.blur();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPress, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPress, true);
    };
  }, []);

  const pick = (found: Listed | undefined) => {
    if (!found) return;
    setOpen(false);
    input.current?.blur();
    onOpen(found.path);
  };

  const at = Math.min(active, Math.max(0, (results?.length ?? 0) - 1));
  const showing = open && asked !== "";
  const listed = showing && results !== null && results.length > 0;

  return (
    <div
      ref={box}
      className={`search${showing ? " open" : ""}`}
      role="search"
      onBlur={(event) => {
        if (!box.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <div className="search-bar">
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM10.7 10.7 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <input
          ref={input}
          type="text"
          value={query}
          placeholder="Search memories"
          aria-label="Search memories"
          role="combobox"
          aria-expanded={listed}
          aria-controls="search-results"
          aria-autocomplete="list"
          aria-activedescendant={listed ? `search-result-${at}` : undefined}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            // Enter also ends a word being composed (Chinese, Japanese): that is not a pick.
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              setOpen(false);
              input.current?.blur();
            } else if (listed && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              const by = event.key === "ArrowDown" ? 1 : -1;
              setActive((at + by + results.length) % results.length);
            } else if (listed && event.key === "Enter") {
              pick(results[at]);
            }
          }}
        />
        {query ? (
          <button
            type="button"
            className="tab-button"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
          >
            <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        ) : (
          <span className="search-key" aria-hidden="true">
            {MAC ? "⌘K" : "Ctrl K"}
          </span>
        )}
      </div>
      {listed && (
        <ul ref={list} id="search-results" className="search-results" role="listbox" aria-label="Memories found">
          {results.map((found, i) => (
            <li
              key={found.path}
              id={`search-result-${i}`}
              className={`search-result${i === at ? " active" : ""}`}
              role="option"
              aria-selected={i === at}
              title={found.path}
              onPointerMove={() => setActive(i)}
              // Keeps the typing place until the click lands.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(found)}
            >
              <div className="search-title">{found.title}</div>
              <div className="search-path">{found.path}</div>
            </li>
          ))}
        </ul>
      )}
      {showing && !listed && (failed || results !== null) && (
        <p className="search-results" role="status">
          {failed ? "Search did not answer. Try again in a moment." : "No memory matches that."}
        </p>
      )}
    </div>
  );
}
