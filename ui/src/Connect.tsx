import { useEffect, useState } from "react";

interface ConnectInfo {
  mcpUrl: string;
  claudeCode: { found: boolean; command: string };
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

/** The connector: everything needed to make Firefly an agent's memory. */
export function Connect() {
  const [info, setInfo] = useState<ConnectInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    fetch("/api/connect")
      .then((res) => res.json())
      .then((data) => setInfo(data as ConnectInfo))
      .catch(() => setInfo(null));
  }, []);

  if (!info) return <p className="empty">Loading…</p>;

  const connectClaudeCode = async () => {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/connect/claude-code", { method: "POST" });
      setResult((await res.json()) as { ok: boolean; message: string });
    } catch {
      setResult({ ok: false, message: "Firefly is not reachable." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="connect">
      <p>
        Connect an agent and Firefly becomes its memory. The agent receives its instructions from Firefly
        when it connects.
      </p>

      <h3>Claude Code</h3>
      {info.claudeCode.found ? (
        <>
          <button type="button" className="primary" onClick={connectClaudeCode} disabled={busy}>
            {busy ? "Connecting…" : "Connect Claude Code"}
          </button>
          {result && <p className={result.ok ? "result ok" : "result bad"}>{result.message}</p>}
          <p className="small">Or run this yourself:</p>
        </>
      ) : (
        <p className="small">Claude Code was not found on this computer. If you install it, run:</p>
      )}
      <Copyable label="Claude Code command" text={info.claudeCode.command} />

      <h3>Any other agent</h3>
      <p className="small">Add an HTTP MCP server with this address:</p>
      <Copyable label="address" text={info.mcpUrl} />
      <p className="small">Or, where the agent takes a config file:</p>
      <Copyable label="config" text={info.json} block />

      <p className="small">Firefly must be running for the agent to reach its memory.</p>
    </div>
  );
}
