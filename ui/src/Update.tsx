import { useEffect, useState } from "react";
import { IN_APP, checkUpdate, installUpdate } from "./desktop";

const EVERY = 6 * 60 * 60 * 1000;

/** Appears when there is a newer firefly, and installs it. */
export function Update() {
  const [version, setVersion] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!IN_APP) return;
    // Being offline is not worth saying: it looks again later.
    const look = () => void checkUpdate().then(setVersion, () => {});
    look();
    const timer = setInterval(look, EVERY);
    return () => clearInterval(timer);
  }, []);

  if (!version) return null;

  const install = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await installUpdate();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className="connection update"
      onClick={() => void install()}
      disabled={busy}
      title={problem ?? "Installs the new version and opens firefly again. Your memories are not touched."}
    >
      {busy ? "Updating…" : problem ? "Update failed. Try again" : `Update to ${version}`}
    </button>
  );
}
