import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

export interface GraphNode {
  id: string;
  label: string;
  kind: "folder" | "file" | "core";
  root?: true;
  missing?: true;
}

export interface GraphEdge {
  source: string;
  target: string;
  type: "hierarchy" | "reference";
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface TrailEdge {
  from: string;
  to: string;
}

/** One option weighed in a folder during an enlighten search. */
export interface ThinkingOption {
  path: string;
  folder: boolean;
  score: number;
}

/** One turn of an enlighten search, as the activity log shows it. */
export interface ThinkingStep {
  folder: string;
  options: ThinkingOption[];
  own: number;
  picked?: string;
  outcome: "best" | "in" | "landed" | "tie" | "broad" | "itself" | "empty";
  clear?: boolean;
}

/** How an enlighten search reached its answer. */
export interface Thinking {
  steps: ThinkingStep[];
  found?: string;
  folder?: boolean;
  runnerUp?: string;
  /** Up to two more memories that came close. */
  also?: string[];
  unknown?: string[];
}

export interface FireflyEvent {
  ts: string;
  session: string | null;
  type:
    | "session-start"
    | "session-end"
    | "enlighten"
    | "write"
    | "modify"
    | "delete"
    | "move"
    | "review"
    | "search"
    | "split"
    | "link"
    | "rewind"
    | "external-edit";
  /** Set when a person did this from the map. */
  actor?: "user";
  /** The call the agent made, when it was remember or forget. */
  tool?: "remember" | "forget" | "dream";
  /** remember: what was saved. forget: the text taken out. dream: what the call read and changed, a line each. */
  text?: string;
  /** search: the words searched for. */
  query?: string;
  /** search: how firefly found its answer, step by step. */
  thinking?: Thinking;
  path?: string;
  from?: string;
  to?: string;
  created?: boolean;
  indexes?: string[];
  change?: "add" | "change" | "remove";
  /** rewind: how many changes were taken back. */
  steps?: number;
  client?: string;
}

export interface SessionSummary {
  id: string;
  client: string | null;
  startedAt: string;
  lastActiveAt: string;
  events: number;
  /** True while the agent behind this session is connected. */
  connected?: boolean;
}

export interface SessionState extends SessionSummary {
  lit: string[];
  latest: string | null;
  trail: TrailEdge[];
  log: FireflyEvent[];
}

/** How far a dream has got: what it has read, and what it is reading now. */
export interface DreamProgress {
  /** When it last took a step. */
  at: string;
  read: string[];
  now: string[];
  /** Set once it has finished: when this page heard (ms since 1970). */
  ended?: number;
  /** True when the agent that was dreaming has left, or has turned to something else. */
  stopped?: boolean;
}

/** How many events the activity log keeps on screen. */
const MAX_EVENTS = 1000;

/** How long a written or linked node stays green, in milliseconds. */
export const FLASH_MS = 2800;

/** The name of the firefly every install starts with. */
export const MAIN = "firefly";

/** The firefly this page is showing: the main one, or the one named in the address (?firefly=name). */
export const FIREFLY = new URLSearchParams(location.search).get("firefly") || MAIN;

/** The address of a request about the firefly on screen. */
export const api = (url: string) =>
  FIREFLY === MAIN ? url : `${url}${url.includes("?") ? "&" : "?"}firefly=${encodeURIComponent(FIREFLY)}`;

/** The map's address for one firefly. */
export const mapUrl = (name: string) => (name === MAIN ? "/" : `/?firefly=${encodeURIComponent(name)}`);

/** Sent on the window when the list of fireflies changes. */
export const FIREFLIES_CHANGED = "firefly:list-changed";

export interface FireflySummary {
  name: string;
  main: boolean;
  /** The address an agent connects to for this firefly. */
  mcpUrl: string;
  memories: number;
  /** How many agent sessions are connected to it right now. */
  connected: number;
}

/** A firefly that was deleted and can still be brought back. */
export interface DeletedFirefly {
  id: string;
  name: string;
  ts: string;
}

const getJson = async <T,>(path: string): Promise<T> => {
  const url = api(path);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await res.json()) as T;
};

export interface FireflyData {
  graph: Graph;
  sessions: SessionSummary[];
  /** Every session's activity together, oldest first. */
  events: FireflyEvent[];
  /** The session shown on the map. */
  session: SessionState | null;
  /** The dream under way, or the one that just finished. */
  dream: DreamProgress | null;
  /** True while following whichever session was active most recently. */
  following: boolean;
  /** Pick a session to show, or null to go back to following the latest. */
  choose: (id: string | null) => void;
  /** True while this page is in touch with firefly. */
  connected: boolean;
  /** True once the list of sessions has arrived for the first time. */
  ready: boolean;
  /** path → time (performance.now) at which its green flash ends */
  flashes: MutableRefObject<Map<string, number>>;
}

/**
 * The map's live data: the graph, the sessions, and the lit state of the
 * session being shown, kept current by the server's event stream.
 */
export function useFirefly(): FireflyData {
  const [graph, setGraph] = useState<Graph>({ nodes: [], edges: [] });
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [events, setEvents] = useState<FireflyEvent[]>([]);
  const [session, setSession] = useState<SessionState | null>(null);
  const [dream, setDream] = useState<DreamProgress | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [ready, setReady] = useState(false);
  const flashes = useRef(new Map<string, number>());

  // The session on screen, readable from inside the socket handler.
  const shown = useRef<string | null>(null);
  const pinned = useRef<string | null>(null);
  const stateRequest = useRef(0);
  const dreamRequest = useRef(0);
  /** True while a dream is under way, as far as this page knows. */
  const dreaming = useRef(false);

  const loadGraph = useCallback(async () => {
    try {
      setGraph(await getJson<Graph>("/api/graph"));
    } catch {
      // The socket's reconnect will bring everything back.
    }
  }, []);

  const loadDream = useCallback(async () => {
    const request = ++dreamRequest.current;
    try {
      const { dream: next } = await getJson<{ dream: DreamProgress | null }>("/api/dream");
      if (request !== dreamRequest.current) return;
      dreaming.current = next !== null;
      // Nothing is being read now in a dream that is paused or finished: its whole walk is behind it.
      const settle = (dream: DreamProgress): DreamProgress => ({ ...dream, read: [...dream.read, ...dream.now], now: [] });
      // A paused dream stays on the map until it goes on; a finished one fades from there.
      setDream((last) => (next ? (next.stopped ? settle(next) : next) : last && !last.ended ? { ...settle(last), ended: Date.now() } : last));
    } catch {
      // The socket's reconnect will bring everything back.
    }
  }, []);

  const loadState = useCallback(async (id: string | null) => {
    shown.current = id;
    const request = ++stateRequest.current;
    if (!id) {
      setSession(null);
      return;
    }
    try {
      const state = await getJson<SessionState>(`/api/sessions/${encodeURIComponent(id)}`);
      // Events arrive quickly: only the newest request may update the screen.
      if (request === stateRequest.current) setSession(state);
    } catch {
      if (request === stateRequest.current) setSession(null);
    }
  }, []);

  const loadEvents = useCallback(async () => {
    try {
      setEvents((await getJson<{ events: FireflyEvent[] }>(`/api/events?limit=${MAX_EVENTS}`)).events);
    } catch {
      // The socket's reconnect will bring everything back.
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const data = await getJson<{ latest: string | null; sessions: SessionSummary[] }>("/api/sessions");
      setSessions(data.sessions);
      setReady(true);
      return data.latest;
    } catch {
      return null;
    }
  }, []);

  const choose = useCallback(
    (id: string | null) => {
      pinned.current = id;
      setChosen(id);
      if (id) void loadState(id);
      else void loadSessions().then((latest) => loadState(latest));
    },
    [loadSessions, loadState],
  );

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const refreshAll = async () => {
      const [latest] = await Promise.all([loadSessions(), loadGraph(), loadEvents(), loadDream()]);
      await loadState(pinned.current ?? latest);
    };

    const onEvent = (event: FireflyEvent) => {
      const now = performance.now();
      setEvents((all) => [...all, event].slice(-MAX_EVENTS));
      const changesGraph =
        event.type === "write" ||
        event.type === "modify" ||
        event.type === "delete" ||
        event.type === "move" ||
        event.type === "link" ||
        event.type === "rewind" ||
        event.type === "external-edit";
      if (changesGraph) void loadGraph();
      // Each step of a dream ends with one row of its own.
      // An agent leaving, or doing something else, may have left a dream unfinished.
      if ((event.type === "review" && event.tool === "dream") || (dreaming.current && event.session)) void loadDream();

      // Follow the most recently active session unless the user picked one.
      // An agent leaving is not activity: it should not pull the map over to it.
      if (event.session && event.type !== "session-end" && !pinned.current && event.session !== shown.current) {
        shown.current = event.session;
      }
      const mine = event.session === shown.current;
      // What the shown session changed flashes green, and so does what you change yourself.
      const flashes_ =
        event.type === "write" ||
        event.type === "modify" ||
        event.type === "link" ||
        event.type === "delete" ||
        event.type === "rewind" ||
        event.type === "move";
      if (flashes_ && (mine || event.actor === "user")) {
        // A deleted memory has no node left to flash; the indexes that lost its entry do.
        const changed = event.type === "delete" ? (event.indexes ?? []) : [event.path, event.to, ...(event.indexes ?? [])];
        for (const p of changed) {
          if (p) flashes.current.set(p, now + FLASH_MS);
        }
      }
      if (event.type === "session-start" || event.type === "session-end" || !event.session || mine) {
        void loadSessions();
      }
      if (mine || event.session === null) void loadState(shown.current);
    };

    const open = () => {
      if (stopped) return;
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${scheme}://${location.host}/ws`);
      socket.onopen = () => {
        setConnected(true);
        void refreshAll();
      };
      socket.onmessage = (message) => {
        try {
          const data = JSON.parse(String(message.data)) as {
            firefly?: string;
            event?: FireflyEvent;
            fireflies?: { change?: string; name?: string; to?: string };
          };
          // A firefly was added or deleted somewhere: the switcher should look again.
          if (data.fireflies) window.dispatchEvent(new CustomEvent(FIREFLIES_CHANGED, { detail: data.fireflies }));
          // The feed carries every firefly's events; this page shows one.
          if (data.event && (data.firefly ?? MAIN) === FIREFLY) onEvent(data.event);
        } catch {
          // Ignore anything that is not an event.
        }
      };
      socket.onclose = () => {
        setConnected(false);
        if (!stopped) retry = setTimeout(open, 1500);
      };
      socket.onerror = () => socket?.close();
    };

    void refreshAll();
    open();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      socket?.close();
    };
  }, [loadDream, loadEvents, loadGraph, loadSessions, loadState]);

  return { graph, sessions, events, session, dream, following: chosen === null, choose, connected, ready, flashes };
}
