import { useEffect, useState } from "react";
import { sessionLabel, tagColor, timeOf } from "./ActivityLog";
import { api, type SessionSummary } from "./api";

interface ConnectInfo {
  mcpUrl: string;
  json: string;
}

function Copyable({ label, text, block }: { label: string; text: string; block?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // The text is selectable, so it can still be copied by hand.
    }
  };
  return (
    <div className="copyable">
      {block ? <pre>{text}</pre> : <code>{text}</code>}
      <button type="button" onClick={copy} aria-label={`Copy ${label}`}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** A chain link pulled apart: disconnect. */
const BrokenChain = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    <path d="M8 2v3M2 8h3M16 19v3M19 16h3" />
  </svg>
);

interface Props {
  /** Sessions whose agent is connected right now. */
  connected: SessionSummary[];
  /** The session the map is showing. */
  shown: string | null;
}

/** How to connect an agent (the same for every agent), and who is connected now. */
export function Connect({ connected, shown }: Props) {
  const [info, setInfo] = useState<ConnectInfo | null>(null);
  const [leaving, setLeaving] = useState<string[]>([]);

  // The list follows firefly's own events, so a disconnected session leaves it by itself.
  const disconnect = async (id: string) => {
    setLeaving((ids) => [...ids, id]);
    try {
      await fetch(api(`/api/sessions/${encodeURIComponent(id)}`), { method: "DELETE" });
    } finally {
      setLeaving((ids) => ids.filter((other) => other !== id));
    }
  };

  useEffect(() => {
    fetch(api("/api/connect"))
      .then((res) => res.json())
      .then((data) => setInfo(data as ConnectInfo))
      .catch(() => setInfo(null));
  }, []);

  return (
    <div className="connect">
      <h3>Connect an agent</h3>
      <p>
        In your agent's settings, add firefly as an MCP server of type HTTP with this address. Then start a
        new session in the agent.
      </p>
      {info ? (
        <>
          <Copyable label="address" text={info.mcpUrl} />
          <p className="small">If the agent takes a config file instead, add this to it:</p>
          <Copyable label="config" text={info.json} block />
        </>
      ) : (
        <p className="small">Loading…</p>
      )}
      <p className="small">
        firefly tells the agent how to use it when it connects, and to use nothing else for memory. firefly
        has to be running for the agent to reach its memory.
      </p>

      <h3>Connected sessions{connected.length > 0 ? ` (${connected.length})` : ""}</h3>
      {connected.length === 0 ? (
        <p className="small">No agent is connected right now.</p>
      ) : (
        <ul className="session-list">
          {connected.map((s) => (
            <li key={s.id}>
              <span className="live-dot" aria-hidden="true" />
              <span className="session-name" style={{ color: tagColor(s.id) }} title={`Session ${s.id}`}>
                {sessionLabel(s.client, s.id)}
              </span>
              <button
                type="button"
                className={`tab-button danger session-disconnect${leaving.includes(s.id) ? " disabled" : ""}`}
                onClick={() => disconnect(s.id)}
                disabled={leaving.includes(s.id)}
                title="Disconnect"
                aria-label={`Disconnect ${sessionLabel(s.client, s.id)}`}
              >
                <BrokenChain />
              </button>
              <span className="session-when">
                since {timeOf(s.startedAt)} · last active {timeOf(s.lastActiveAt)}
                {s.id === shown ? " · on the map" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
