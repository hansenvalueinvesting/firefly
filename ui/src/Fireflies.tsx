import { useState, type FormEvent } from "react";
import { FIREFLY, mapUrl, type FireflySummary } from "./api";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface Props {
  /** Every firefly on this device, the main one first. */
  fireflies: FireflySummary[];
  /** Ask for the list again, after something changed. */
  onChanged: () => void;
}

/** The fireflies on this device: go into one, or start a new one. */
export function Fireflies({ fireflies, onChanged }: Props) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || name.trim() === "") return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/fireflies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await res.json()) as { name?: string; error?: string };
      if (!res.ok || !data.name) throw new Error(data.error ?? "firefly could not start it.");
      onChanged();
      // Go straight into it: its Connection tab has the address for its agent.
      location.assign(mapUrl(data.name));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="connect fireflies">
      <p className="small">
        Each firefly is a separate memory with its own address. An agent uses the one it is connected to and
        cannot see the others.
      </p>
      <ul className="firefly-list">
        {fireflies.map((f) => {
          const here = f.name === FIREFLY;
          const body = (
            <>
              <span className={f.connected > 0 ? "live-dot" : "connection-dot"} aria-hidden="true" />
              <span className="firefly-name">{f.name}</span>
              <span className="firefly-state">{here ? "on screen" : "open"}</span>
              <span className="firefly-detail">
                {count(f.memories, "memory", "memories")} ·{" "}
                {f.connected > 0 ? count(f.connected, "agent connected", "agents connected") : "no agent connected"}
              </span>
              <code className="firefly-address">{f.mcpUrl}</code>
            </>
          );
          return (
            <li key={f.name}>
              {here ? (
                <div className="firefly-row here" aria-current="page">
                  {body}
                </div>
              ) : (
                <a className="firefly-row" href={mapUrl(f.name)}>
                  {body}
                </a>
              )}
            </li>
          );
        })}
      </ul>

      <h3>Start a new firefly</h3>
      <form className="firefly-new" onSubmit={create}>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="its name, for example claude"
          aria-label="Name of the new firefly"
          maxLength={32}
          spellCheck={false}
          autoComplete="off"
        />
        <button type="submit" className="mini primary" disabled={busy || name.trim() === ""}>
          {busy ? "Starting…" : "Start"}
        </button>
      </form>
      {error ? (
        <p className="small firefly-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="small">It starts empty. Its name becomes part of its address, so keep it short.</p>
      )}
    </div>
  );
}
