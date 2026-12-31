import { useEffect, useState } from "react";
import { sessionLabel, tagColor, timeOf } from "./ActivityLog";
import { api, type SessionSummary } from "./api";
import { IN_APP, openAtLogin, opensAtLogin } from "./desktop";

/** For agents that connect but do not pass on what firefly tells them. Also in docs/documentation.html. */
const INSTRUCTIONS =
  'You have a memory called firefly, available through its tools. At the start of every session, before you answer, read its command descriptions and call enlighten("CORE.md") for your standing instructions. If the firefly tools are not available, tell me.';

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

interface RemoteInfo {
  on: boolean;
  url?: string;
  problem?: string;
  fix?: string;
}

/** Remote memory access: a switch, and the link Tailscale makes for this firefly when it is on. */
function Remote() {
  const [info, setInfo] = useState<RemoteInfo | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(api("/api/remote"))
      .then((res) => res.json())
      .then((data) => setInfo(data as RemoteInfo))
      .catch(() => setInfo(null));
  }, []);

  const turn = async (on: boolean) => {
    setBusy(true);
    try {
      const res = await fetch(api("/api/remote"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ on }),
      });
      const data = (await res.json()) as RemoteInfo & { error?: string };
      setInfo(data.error ? { on: info?.on ?? false, problem: data.error } : data);
    } catch {
      setInfo({ on: info?.on ?? false, problem: "firefly did not answer." });
    } finally {
      setBusy(false);
    }
  };

  const on = info?.on ?? false;
  return (
    <>
      <h3>Remote memory access</h3>
      <label className="remote-switch">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={busy || !info}
          onChange={(e) => void turn(e.target.checked)}
        />
        <span className="remote-track" aria-hidden="true" />
        <span>{busy ? (on ? "Turning off…" : "Making the link…") : on ? "On" : "Off"}</span>
      </label>
      {info?.url && (
        <>
          <p className="small">Agents on other computers and in the cloud connect to this firefly at this address:</p>
          <Copyable label="remote address" text={info.url} />
          <p className="small">
            Anyone who has this address can read and change this firefly's memory, so share it only with your
            own agents. Turning remote access off and on again makes a new address.
          </p>
        </>
      )}
      {info?.problem && (
        <p className="small firefly-error">
          {info.problem}
          {info.fix && (
            <>
              {" "}
              <a href={info.fix} target="_blank" rel="noreferrer">
                {info.fix}
              </a>
            </>
          )}
        </p>
      )}
      {!info?.url && !info?.problem && (
        <p className="small">
          Lets agents outside this computer use this firefly, through a link made by Tailscale. Tailscale has
          to be installed on this computer.
        </p>
      )}
    </>
  );
}

/** Whether firefly opens by itself when the computer starts. Only the app can. */
function AtLogin() {
  const [on, setOn] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    opensAtLogin().then(setOn, () => setOn(null));
  }, []);

  const turn = async (wanted: boolean) => {
    setProblem(null);
    try {
      setOn(await openAtLogin(wanted));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <>
      <h3>Open at login</h3>
      <label className="remote-switch">
        <input
          type="checkbox"
          role="switch"
          checked={on ?? false}
          disabled={on === null}
          onChange={(e) => void turn(e.target.checked)}
        />
        <span className="remote-track" aria-hidden="true" />
        <span>{on ? "On" : "Off"}</span>
      </label>
      <p className="small">Starts firefly without its window when you log in, so agents can always reach their memory.</p>
      {problem && <p className="small firefly-error">{problem}</p>}
    </>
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
        has to be running for the agent to reach its memory{IN_APP ? "; closing this window leaves it running" : ""}.
      </p>
      <p className="small">
        Some agents do not pass this on. If a new session does not use firefly, add this to the agent's custom
        instructions:
      </p>
      <Copyable label="instructions" text={INSTRUCTIONS} />

      {IN_APP && <AtLogin />}

      <Remote />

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
