import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityLog } from "./ActivityLog";
import { FIREFLIES_CHANGED, FIREFLY, MAIN, mapUrl, useFirefly, type DeletedFirefly, type FireflySummary } from "./api";
import { Connect } from "./Connect";
import { Fireflies } from "./Fireflies";
import { FloatingTab } from "./FloatingTab";
import { Logo } from "./Logo";
import { MemoryMap } from "./Map";
import { ReaderTab } from "./Reader";
import { Rewind, RewindIcon } from "./Rewind";
import { Search } from "./Search";
import { Update } from "./Update";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function App() {
  const firefly = useFirefly();
  const { session, connected, graph } = firefly;

  /** The memories open in reader tabs. Nothing is open until a node is clicked. */
  const [readers, setReaders] = useState<Array<{ path: string; slot: number; raise: number }>>([]);
  /** The memory most recently opened: outlined on the map. */
  const [selected, setSelected] = useState<string | null>(null);
  /** Bumped to ask the map to bring the selected node into view. */
  const [focus, setFocus] = useState(0);
  const [connectOpen, setConnectOpen] = useState(false);
  const [rewindOpen, setRewindOpen] = useState(false);
  const [rewindable, setRewindable] = useState(0);
  const [version, setVersion] = useState(0);
  /** Which firefly is running, shown quietly in the corner. */
  const [release, setRelease] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/info")
      .then((res) => res.json())
      .then((info: { version?: string }) => setRelease(info.version ?? null))
      .catch(() => setRelease(null));
  }, [connected]);

  /** The fireflies on this device, for the switcher. */
  const [fireflies, setFireflies] = useState<FireflySummary[]>([]);
  const [deleted, setDeleted] = useState<DeletedFirefly[]>([]);
  const [firefliesOpen, setFirefliesOpen] = useState(false);
  const loadFireflies = useCallback(() => {
    fetch("/api/fireflies")
      .then((res) => res.json())
      .then((data: { fireflies?: FireflySummary[]; deleted?: DeletedFirefly[] }) => {
        const found = data.fireflies ?? [];
        // An address naming a firefly that is not here: show the main one instead.
        if (FIREFLY !== MAIN && found.length > 0 && !found.some((f) => f.name === FIREFLY)) location.replace("/");
        setFireflies(found);
        setDeleted(data.deleted ?? []);
      })
      .catch(() => {});
  }, []);
  // Kept current while its tab is open, since agents come and go in the other fireflies too.
  useEffect(() => {
    loadFireflies();
    if (!firefliesOpen) return;
    const timer = setInterval(loadFireflies, 3000);
    return () => clearInterval(timer);
  }, [loadFireflies, firefliesOpen, connected]);
  // Added or deleted from the terminal, by an agent or in another window.
  useEffect(() => {
    const onChange = (event: Event) => {
      const what = (event as CustomEvent<{ change?: string; name?: string; to?: string } | undefined>).detail;
      // The firefly on screen was renamed: follow it to its new address.
      if (what?.change === "renamed" && what.name === FIREFLY && what.to) location.replace(mapUrl(what.to));
      else loadFireflies();
    };
    window.addEventListener(FIREFLIES_CHANGED, onChange);
    return () => window.removeEventListener(FIREFLIES_CHANGED, onChange);
  }, [loadFireflies]);
  useEffect(() => {
    document.title = FIREFLY === MAIN ? "firefly" : `${FIREFLY} · firefly`;
  }, []);

  // The reader reloads when the memory changes underneath it.
  useEffect(() => setVersion((v) => v + 1), [graph]);

  /** Open a memory in its own tab, or bring its tab forward if it is already open. */
  const read = useCallback((path: string) => {
    setSelected(path);
    setReaders((tabs) => {
      if (tabs.some((t) => t.path === path)) {
        return tabs.map((t) => (t.path === path ? { ...t, raise: t.raise + 1 } : t));
      }
      // Each new tab opens a little further down and left, so none hides another's header.
      const used = new Set(tabs.map((t) => t.slot));
      let slot = 0;
      while (used.has(slot)) slot++;
      return [...tabs, { path, slot, raise: 0 }];
    });
  }, []);

  /** As above, and bring its node into view on the map (a log entry or a [[link]] was clicked). */
  const open = useCallback(
    (path: string) => {
      read(path);
      setFocus((n) => n + 1);
    },
    [read],
  );

  const close = useCallback((path: string) => {
    setReaders((tabs) => tabs.filter((t) => t.path !== path));
    setSelected((current) => (current === path ? null : current));
  }, []);

  // The way a dream has walked: every path from core to what it has read, and to what it is reading now.
  const dreamed = useMemo(() => {
    const { dream } = firefly;
    if (!dream) return null;
    const parentOf = new Map<string, string>();
    for (const edge of graph.edges) if (edge.type === "hierarchy") parentOf.set(edge.target, edge.source);
    /** Each node and edge walked, true where the dream is now. */
    const nodes = new Map<string, boolean>();
    const edges = new Map<string, boolean>();
    const walk = (id: string, now: boolean) => {
      nodes.set(id, now);
      const seen = new Set([id]);
      for (let at = id, up = parentOf.get(at); up && !seen.has(up); at = up, up = parentOf.get(at)) {
        seen.add(up);
        edges.set(`${up}\n${at}`, now);
        if (!nodes.has(up)) nodes.set(up, false);
      }
    };
    for (const id of dream.read) walk(id, false);
    for (const id of dream.now) walk(id, true);
    return { nodes, edges, at: Date.parse(dream.at), ended: dream.ended };
  }, [firefly.dream, graph]);

  // What the shown session has read, and when. A read lights the whole path to the memory, from
  // core down, so nothing is ever lit without what leads to it, and the path fades as one.
  const reading = useMemo(() => {
    const parentOf = new Map<string, string>();
    const linked = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.type === "hierarchy") parentOf.set(edge.target, edge.source);
      else linked.add(`${edge.source}\n${edge.target}`);
    }
    /** Core, then each folder on the way down, then the memory itself. */
    const pathTo = (id: string) => {
      const chain = [id];
      const seen = new Set(chain);
      for (let up = parentOf.get(id); up && !seen.has(up); up = parentOf.get(up)) {
        chain.unshift(up);
        seen.add(up);
      }
      return chain;
    };

    const litAt = new Map<string, number>();
    const trail: Array<{ from: string; to: string; at: number }> = [];
    let latest: string | null = null;
    for (const event of session?.log ?? []) {
      if (event.type !== "enlighten" || !event.path || event.session !== session?.id) continue;
      const at = Date.parse(event.ts);
      // Reached by following a [[link]] from another memory: the path runs through that memory.
      const viaLink = event.from !== undefined && linked.has(`${event.from}\n${event.path}`);
      const chain = viaLink ? [...pathTo(event.from!), event.path] : pathTo(event.path);
      chain.forEach((id, i) => {
        litAt.set(id, Math.max(litAt.get(id) ?? 0, at));
        if (i > 0) trail.push({ from: chain[i - 1]!, to: id, at });
      });
      latest = event.path;
    }
    return { litAt, trail, latest };
  }, [session, graph]);

  // Agents connected right now. If this page has lost firefly, it cannot vouch for any.
  const live = connected ? firefly.sessions.filter((s) => s.connected) : [];
  const anyConnected = live.length > 0;

  // The connection tab starts open only when no agent is connected, since that is
  // when its instructions are needed. Opened that way, it closes again by itself
  // once an agent connects; a tab the user opened stays until they close it.
  const [openedForUser, setOpenedForUser] = useState<boolean | null>(null);
  useEffect(() => {
    if (!firefly.ready) return;
    if (openedForUser === null) {
      setOpenedForUser(false);
      setConnectOpen(!anyConnected);
    } else if (!openedForUser && anyConnected) {
      setConnectOpen(false);
    }
  }, [firefly.ready, anyConnected, openedForUser]);

  // All sessions together by default; one session's own log once it is picked.
  const logEvents = firefly.following ? firefly.events : (session?.log ?? []);

  const width = window.innerWidth;
  const height = window.innerHeight;

  return (
    <>
      <MemoryMap
        graph={graph}
        litAt={reading.litAt}
        latest={reading.latest}
        trail={reading.trail}
        dream={dreamed}
        flashes={firefly.flashes}
        selected={selected}
        focus={focus}
        onSelect={read}
      />

      <header className="brand">
        <Logo />
        <div>
          <h1>firefly</h1>
          <p>lighting the path onwards</p>
        </div>
      </header>

      {release && <p className="release">firefly {release}</p>}
      <p className="release counts">
        {plural(graph.nodes.filter((n) => n.kind === "folder").length, "folder", "folders")} ·{" "}
        {plural(graph.nodes.filter((n) => n.kind !== "folder").length, "memory", "memories")} ·{" "}
        {plural(graph.edges.length, "path", "paths")}
      </p>

      <Search version={version} onOpen={open} />

      <div className="top-right">
        <Update />
        <button
          type="button"
          className="connection"
          onClick={() => setRewindOpen((v) => !v)}
          aria-expanded={rewindOpen}
          aria-haspopup="dialog"
          title="Take back recent changes to this memory"
        >
          <RewindIcon />
          Rewind
        </button>
        <button
          type="button"
          className="connection switcher"
          onClick={() => setFirefliesOpen((v) => !v)}
          aria-expanded={firefliesOpen}
          aria-haspopup="dialog"
          title="The fireflies on this device"
        >
          <span className="switcher-name">{FIREFLY}</span>
          <svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 4 6 8 9.5 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          type="button"
          className={`connection${anyConnected ? " on" : ""}`}
          onClick={() => {
            setOpenedForUser(true);
            setConnectOpen((v) => !v);
          }}
          aria-expanded={connectOpen}
          aria-haspopup="dialog"
        >
          <span className="connection-dot" aria-hidden="true" />
          {anyConnected ? "Connected" : "Disconnected"}
        </button>
      </div>

      <FloatingTab
        id="activity"
        title="Activity"
        initial={{ x: 22, y: 92, w: 340, h: Math.min(380, height - 128) }}
      >
        <ActivityLog
          events={logEvents}
          sessions={firefly.sessions}
          current={session?.id ?? null}
          following={firefly.following}
          onChoose={firefly.choose}
          onSelect={open}
        />
      </FloatingTab>

      {readers.map((tab) => (
        <ReaderTab
          key={tab.path}
          path={tab.path}
          nodes={graph.nodes.map((n) => n.id)}
          version={version}
          raise={tab.raise}
          initial={{
            x: width - 400 - 22 - (tab.slot % 6) * 28,
            y: 72 + (tab.slot % 6) * 28,
            w: 400,
            h: Math.min(460, height - 112),
          }}
          onOpen={open}
          onClose={() => close(tab.path)}
        />
      ))}

      {rewindOpen && (
        <FloatingTab
          id="rewind"
          title="Rewind"
          initial={{ x: 22 + 340 + 12, y: 92, w: 360, h: Math.min(440, height - 128) }}
          extra={rewindable === 1 ? "1 change" : `${rewindable} changes`}
          collapsible={false}
          onClose={() => setRewindOpen(false)}
        >
          <Rewind version={version} sessions={firefly.sessions} onOpen={open} onCount={setRewindable} />
        </FloatingTab>
      )}

      {firefliesOpen && (
        <FloatingTab
          id="fireflies"
          title="fireflies"
          initial={{ x: Math.max(22, width - 420 - 22 - 380 - 12), y: 60, w: 380, h: Math.min(440, height - 84) }}
          extra={fireflies.length === 1 ? "1 on this device" : `${fireflies.length} on this device`}
          collapsible={false}
          onClose={() => setFirefliesOpen(false)}
        >
          <Fireflies fireflies={fireflies} deleted={deleted} onChanged={loadFireflies} />
        </FloatingTab>
      )}

      {connectOpen && (
        <FloatingTab
          id="connection"
          title="Connection"
          initial={{ x: width - 420 - 22, y: 60, w: 420, h: Math.min(660, height - 84) }}
          extra={anyConnected ? `${live.length} ${live.length === 1 ? "connection" : "connections"}` : "no connections"}
          onClose={() => setConnectOpen(false)}
        >
          <Connect connected={live} shown={session?.id ?? null} />
        </FloatingTab>
      )}
    </>
  );
}
