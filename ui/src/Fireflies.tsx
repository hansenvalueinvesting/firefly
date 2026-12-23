import { useState, type FormEvent } from "react";
import { timeOf } from "./ActivityLog";
import { FIREFLY, mapUrl, type DeletedFirefly, type FireflySummary } from "./api";
import { BinIcon, PencilIcon, TabButton } from "./FloatingTab";

/**
 * firefly's answer to a request. The map is read from disk each time the page
 * loads, so after an update it can be newer than a firefly that has not been
 * restarted, which then answers a request it does not know with a web page.
 */
async function answer<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new Error(
      "The firefly that is running is older than this page, so it cannot do this yet. Quit firefly, open it again and try again.",
    );
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface Props {
  /** Every firefly on this device, the default one first. */
  fireflies: FireflySummary[];
  /** The deleted ones that can still be brought back, the latest first. */
  deleted: DeletedFirefly[];
  /** Ask for the list again, after something changed. */
  onChanged: () => void;
}

/** The fireflies on this device: go into one, start a new one, rename one, delete one or bring one back. */
export function Fireflies({ fireflies, deleted, onChanged }: Props) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The firefly being asked about before it is deleted. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The firefly being renamed, and the name typed so far. */
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);

  const rename = async (event: FormEvent, target: string) => {
    event.preventDefault();
    if (saving || newName.trim() === "") return;
    setSaving(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/fireflies/${encodeURIComponent(target)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newName }),
      });
      const data = await answer<{ name?: string; error?: string }>(res);
      if (!res.ok || !data.name) throw new Error(data.error ?? "firefly could not rename it.");
      setRenaming(null);
      // The one on screen has a new address: follow it there.
      if (target === FIREFLY) location.assign(mapUrl(data.name));
      else onChanged();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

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
      const data = await answer<{ name?: string; error?: string }>(res);
      if (!res.ok || !data.name) throw new Error(data.error ?? "firefly could not start it.");
      onChanged();
      // Go straight into it: its Connection tab has the address for its agent.
      location.assign(mapUrl(data.name));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const remove = async (target: string) => {
    setDeleting(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/fireflies/${encodeURIComponent(target)}`, { method: "DELETE" });
      const data = await answer<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error ?? "firefly could not delete it.");
      setConfirming(null);
      // The one on screen is gone: go back to the default.
      if (target === FIREFLY) location.assign("/");
      else onChanged();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  /** The deleted firefly being brought back, and what went wrong if it could not be. */
  const [returning, setReturning] = useState<string | null>(null);
  const [unreturned, setUnreturned] = useState<string | null>(null);

  const bringBack = async (id: string) => {
    setReturning(id);
    setUnreturned(null);
    try {
      const res = await fetch("/api/fireflies/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await answer<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error ?? "firefly could not bring it back.");
      onChanged();
    } catch (err) {
      setUnreturned(err instanceof Error ? err.message : String(err));
    } finally {
      setReturning(null);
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
                {f.connected > 0 ? count(f.connected, "connection", "connections") : "no connections"}
              </span>
              <code className="firefly-address">{f.mcpUrl}</code>
            </>
          );
          return (
            <li key={f.name} className={here ? "here" : undefined}>
              <div className="firefly-item">
                {here ? (
                  <div className="firefly-row" aria-current="page">
                    {body}
                  </div>
                ) : (
                  <a className="firefly-row" href={mapUrl(f.name)}>
                    {body}
                  </a>
                )}
                <TabButton
                  label={f.main ? "The default firefly cannot be renamed" : `Rename the firefly ${f.name}`}
                  active={renaming === f.name}
                  disabled={f.main}
                  onClick={() => {
                    setProblem(null);
                    setConfirming(null);
                    setNewName(f.name);
                    setRenaming((current) => (current === f.name ? null : f.name));
                  }}
                >
                  <PencilIcon />
                </TabButton>
                <TabButton
                  label={
                    f.main
                      ? "The default firefly cannot be deleted"
                      : `Delete the firefly ${f.name}`
                  }
                  active={confirming === f.name}
                  danger
                  disabled={f.main}
                  onClick={() => {
                    setProblem(null);
                    setRenaming(null);
                    setConfirming((current) => (current === f.name ? null : f.name));
                  }}
                >
                  <BinIcon />
                </TabButton>
              </div>
              {renaming === f.name && (
                <form className="firefly-confirm" onSubmit={(event) => rename(event, f.name)}>
                  <span className="reader-ask">
                    Rename {f.name}. Its address changes with its name
                    {f.connected > 0 ? `, and ${count(f.connected, "agent", "agents")} will need reconnecting.` : "."}
                  </span>
                  <input
                    type="text"
                    className="firefly-rename"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="firefly name"
                    aria-label={`New name for ${f.name}`}
                    maxLength={32}
                    spellCheck={false}
                    autoComplete="off"
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="mini primary"
                    disabled={saving || newName.trim() === "" || newName.trim() === f.name}
                  >
                    {saving ? "Renaming…" : "Rename"}
                  </button>
                  <button type="button" className="mini" onClick={() => setRenaming(null)} disabled={saving}>
                    Cancel
                  </button>
                  {problem && (
                    <span className="firefly-error" role="alert">
                      {problem}
                    </span>
                  )}
                </form>
              )}
              {confirming === f.name && (
                <div className="firefly-confirm">
                  <span className="reader-ask">
                    Delete {f.name} and its {count(f.memories, "memory", "memories")}?
                    {f.connected > 0 ? ` ${count(f.connected, "agent is", "agents are")} connected to it.` : ""} You
                    can bring it back for 14 days.
                  </span>
                  <button type="button" className="mini danger" onClick={() => remove(f.name)} disabled={deleting}>
                    {deleting ? "Deleting…" : "Delete"}
                  </button>
                  <button type="button" className="mini" onClick={() => setConfirming(null)} disabled={deleting}>
                    Keep
                  </button>
                  {problem && (
                    <span className="firefly-error" role="alert">
                      {problem}
                    </span>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {deleted.length > 0 && (
        <>
          <h3>Deleted in the last 14 days</h3>
          <ul className="rewind-list">
            {deleted.map((d) => (
              <li key={d.id}>
                <div className="rewind-row">
                  <span className="rewind-what">{d.name}</span>
                  <button type="button" className="mini" onClick={() => bringBack(d.id)} disabled={returning !== null}>
                    {returning === d.id ? "Bringing back…" : "Bring back"}
                  </button>
                  <span className="rewind-meta">{timeOf(d.ts)}</span>
                </div>
              </li>
            ))}
          </ul>
          {unreturned && (
            <p className="small firefly-error" role="alert">
              {unreturned}
            </p>
          )}
        </>
      )}

      <h3>Start a new firefly</h3>
      <form className="firefly-new" onSubmit={create}>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="firefly name"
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
