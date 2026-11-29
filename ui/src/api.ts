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

export interface FireflyEvent {
  ts: string;
  session: string | null;
  type: "session-start" | "enlighten" | "write" | "link" | "external-edit";
  path?: string;
  from?: string;
  to?: string;
  created?: boolean;
  indexes?: string[];
  change?: "add" | "change" | "remove";
  client?: string;
}

export interface SessionSummary {
  id: string;
  client: string | null;
  startedAt: string;
  lastActiveAt: string;
  events: number;
}

export interface SessionState extends SessionSummary {
  lit: string[];
  latest: string | null;
  trail: TrailEdge[];
  log: FireflyEvent[];
}

/** How long a written or linked node stays green, in milliseconds. */
export const FLASH_MS = 2800;

const getJson = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await res.json()) as T;
};

export interface Firefly {
  graph: Graph;
  sessions: SessionSummary[];
  /** The session shown on the map. */
  session: SessionState | null;
  /** True while following whichever session was active most recently. */
  following: boolean;
  /** Pick a session to show, or null to go back to following the latest. */
  choose: (id: string | null) => void;
  connected: boolean;
  /** True once the live connection has been up at least once. */
  everConnected: boolean;
  /** path → time (performance.now) at which its green flash ends */
  flashes: MutableRefObject<Map<string, number>>;
}

/**
 * The map's live data: the graph, the sessions, and the lit state of the
 * session being shown, kept current by the server's event stream.
 */
export function useFirefly(): Firefly {
  const [graph, setGraph] = useState<Graph>({ nodes: [], edges: [] });
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [session, setSession] = useState<SessionState | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [everConnected, setEverConnected] = useState(false);
  const flashes = useRef(new Map<string, number>());

  // The session on screen, readable from inside the socket handler.
  const shown = useRef<string | null>(null);
  const pinned = useRef<string | null>(null);
  const stateRequest = useRef(0);

  const loadGraph = useCallback(async () => {
    try {
      setGraph(await getJson<Graph>("/api/graph"));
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

  const loadSessions = useCallback(async () => {
    try {
      const data = await getJson<{ latest: string | null; sessions: SessionSummary[] }>("/api/sessions");
      setSessions(data.sessions);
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
      const [latest] = await Promise.all([loadSessions(), loadGraph()]);
      await loadState(pinned.current ?? latest);
    };

    const onEvent = (event: FireflyEvent) => {
      const now = performance.now();
      const changesGraph = event.type === "write" || event.type === "link" || event.type === "external-edit";
      if (changesGraph) void loadGraph();

      // Follow the most recently active session unless the user picked one.
      if (event.session && !pinned.current && event.session !== shown.current) {
        shown.current = event.session;
      }
      const mine = event.session === shown.current;
      if (mine && (event.type === "write" || event.type === "link")) {
        for (const p of [event.path, event.to, ...(event.indexes ?? [])]) {
          if (p) flashes.current.set(p, now + FLASH_MS);
        }
      }
      if (event.type === "session-start" || !event.session || mine) void loadSessions();
      if (mine || event.session === null) void loadState(shown.current);
    };

    const open = () => {
      if (stopped) return;
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${scheme}://${location.host}/ws`);
      socket.onopen = () => {
        setConnected(true);
        setEverConnected(true);
        void refreshAll();
      };
      socket.onmessage = (message) => {
        try {
          const data = JSON.parse(String(message.data)) as { event?: FireflyEvent };
          if (data.event) onEvent(data.event);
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
  }, [loadGraph, loadSessions, loadState]);

  return { graph, sessions, session, following: chosen === null, choose, connected, everConnected, flashes };
}
