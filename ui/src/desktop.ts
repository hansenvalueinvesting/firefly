/**
 * What the page can ask of the firefly app it is shown in. In a browser there
 * is no app, and nothing here is offered.
 */
type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

const invoke = (window as { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__?.core?.invoke;

export const IN_APP = invoke !== undefined;

const ask = <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
  invoke ? invoke<T>(command, args) : Promise.reject(new Error("This page is not in the firefly app."));

/** The newer version there is, or null. */
export const checkUpdate = () => ask<string | null>("check_update");
/** Installs the newest version. The app closes and opens again when it is done. */
export const installUpdate = () => ask<void>("install_update");
export const opensAtLogin = () => ask<boolean>("opens_at_login");
export const openAtLogin = (on: boolean) => ask<boolean>("open_at_login", { on });
