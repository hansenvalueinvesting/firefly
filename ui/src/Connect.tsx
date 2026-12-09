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
                className="mini session-disconnect"
                onClick={() => disconnect(s.id)}
                disabled={leaving.includes(s.id)}
                aria-label={`Disconnect ${sessionLabel(s.client, s.id)}`}
              >
                Disconnect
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
