import { useCallback, useEffect, useState } from "react";
import { ActivityLog } from "./ActivityLog";
import { useFirefly } from "./api";
import { Connect } from "./Connect";
import { FloatingTab } from "./FloatingTab";
import { Logo } from "./Logo";
import { MemoryMap } from "./Map";
import { Reader } from "./Reader";

export function App() {
  const firefly = useFirefly();
  const { session, connected, graph } = firefly;

  const [selected, setSelected] = useState<string | null>(null);
  /** Bumped to ask the map to bring the selected node into view. */
  const [focus, setFocus] = useState(0);
  const [connectOpen, setConnectOpen] = useState(false);
  const [version, setVersion] = useState(0);

  // The reader reloads when the memory changes underneath it.
  useEffect(() => setVersion((v) => v + 1), [graph]);

  // First run, no agent yet: show how to connect one.
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    if (connected && !offered) {
      setOffered(true);
      if (firefly.sessions.length === 0 && session === null) setConnectOpen(true);
    }
  }, [connected, offered, firefly.sessions.length, session]);

  const open = useCallback((path: string) => {
    setSelected(path);
    setFocus((n) => n + 1);
  }, []);

  const width = window.innerWidth;
  const height = window.innerHeight;

  return (
    <>
      <MemoryMap
        graph={graph}
        lit={session?.lit ?? []}
        latest={session?.latest ?? null}
        trail={session?.trail ?? []}
        flashes={firefly.flashes}
        selected={selected}
        focus={focus}
        onSelect={setSelected}
      />

      <header className="brand">
        <Logo />
        <div>
          <h1>Firefly</h1>
          <p>Lighting the path onwards</p>
        </div>
      </header>

      <div className="topright">
        <div className="status" role="status">
          <span className={`dot${connected ? " on" : ""}`} />
          {!connected ? (
            <span>{firefly.everConnected ? "Reconnecting…" : "Connecting…"}</span>
          ) : session ? (
            <span>
              <strong>{session.client ?? "Agent"}</strong> · {session.lit.length} lit
            </span>
          ) : (
            <span>No agent yet</span>
          )}
        </div>
        <button type="button" className="pill" onClick={() => setConnectOpen((v) => !v)} aria-pressed={connectOpen}>
          Connect
        </button>
      </div>

      <FloatingTab
        id="activity"
        title="Activity"
        initial={{ x: 22, y: 92, w: 340, h: Math.min(380, height - 128) }}
        extra={session ? `${session.log.length} events` : undefined}
      >
        <ActivityLog
          events={session?.log ?? []}
          sessions={firefly.sessions}
          current={session?.id ?? null}
          following={firefly.following}
          onChoose={firefly.choose}
          onSelect={open}
        />
      </FloatingTab>

      <FloatingTab
        id="reader"
        title="Reader"
        initial={{ x: width - 400 - 22, y: 70, w: 400, h: Math.min(480, height - 110) }}
        extra={selected ?? undefined}
      >
        <Reader path={selected} version={version} onOpen={open} />
      </FloatingTab>

      {connectOpen && (
        <FloatingTab
          id="connect"
          title="Connect your agent"
          initial={{ x: Math.max(22, (width - 440) / 2), y: Math.max(60, (height - 500) / 2), w: 440, h: Math.min(500, height - 90) }}
          onClose={() => setConnectOpen(false)}
        >
          <Connect />
        </FloatingTab>
      )}
    </>
  );
}
