import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fireflyHome } from "./memory.js";
import { NO_TAILSCALE, readSecret, type Tailscale } from "./remote.js";
import { startServer, type RunningServer } from "./server.js";

let home: string;
let server: RunningServer;
const clients: Client[] = [];

/** A stand-in for Tailscale: it records the links it was asked for and where each one leads. */
const links = new Map<string, string>();
let funnel: "on" | "not enabled" = "on";
const fake: Tailscale = async (args) => {
  if (args[0] === "status") return { ok: true, out: JSON.stringify({ BackendState: "Running", Self: { DNSName: "my-mac.example.ts.net." } }) };
  const mount = args.find((a) => a.startsWith("--set-path="))!.slice("--set-path=".length);
  if (args.at(-1) === "off") {
    links.delete(mount);
    return { ok: true, out: "" };
  }
  if (funnel === "not enabled") return { ok: false, out: "Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n  https://login.tailscale.com/f/funnel?node=abc" };
  links.set(mount, args.at(-1)!);
  return { ok: true, out: "" };
};

const start = async (tailscale: () => Promise<Tailscale | null> = async () => fake) => {
  server = await startServer({ home, port: 0, tailscale });
};
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-remote-"));
  links.clear();
  funnel = "on";
});
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => {});
  await server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const get = async (route: string) => (await fetch(`${server.url}${route}`)).json() as Promise<any>;
const post = async (route: string, body: unknown) =>
  (await fetch(`${server.url}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
const connect = async (url: string) => {
  const client = new Client({ name: "far-agent", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  clients.push(client);
  return client;
};
/** Where a public address leads on this computer, as Tailscale would send it. */
const behind = (url: string) => links.get(new URL(url).pathname)!;

describe("remote memory access", () => {
  it("is off until turned on, then gives a link that reaches that firefly only", async () => {
    await start();
    await post("/api/fireflies", { name: "work" });
    expect(await get("/api/remote?firefly=work")).toEqual({ on: false });

    const info = await post("/api/remote?firefly=work", { on: true });
    expect(info.on).toBe(true);
    expect(info.url).toMatch(/^https:\/\/my-mac\.example\.ts\.net\/firefly\/[A-Za-z0-9_-]{32}$/);
    expect(await get("/api/remote?firefly=work")).toEqual(info);
    expect(await get("/api/remote")).toEqual({ on: false });

    const agent = await connect(behind(info.url));
    const tools = (await agent.listTools()).tools.map((t) => t.name);
    expect(tools).toContain("remember");
    const sessions = await get("/api/sessions?firefly=work");
    expect(sessions.sessions.some((s: any) => s.client === "far-agent")).toBe(true);
    expect((await get("/api/sessions")).sessions).toEqual([]);
  });

  it("serves nothing else at the door", async () => {
    await start();
    const info = await post("/api/remote", { on: true });
    const door = new URL(behind(info.url)).origin;
    for (const route of ["/", "/api/graph", "/mcp", "/mcp/firefly", "/wrong-secret"]) {
      expect((await fetch(`${door}${route}`)).status).toBe(404);
      expect((await fetch(`${door}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(404);
    }
  });

  it("does not let a link use a session of another firefly", async () => {
    await start();
    const info = await post("/api/remote", { on: true });
    await post("/api/fireflies", { name: "work" });
    const local = new StreamableHTTPClientTransport(new URL(`${server.url}/mcp/work`));
    const client = new Client({ name: "near-agent", version: "1.0.0" });
    await client.connect(local);
    clients.push(client);
    const res = await fetch(behind(info.url), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-session-id": local.sessionId! },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(404);
  });

  it("turning it off takes the link down, and turning it on again makes a new one", async () => {
    await start();
    const first = await post("/api/remote", { on: true });
    const led = behind(first.url);
    expect(await post("/api/remote", { on: false })).toEqual({ on: false });
    expect(links.size).toBe(0);
    expect((await fetch(led, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(404);
    const second = await post("/api/remote", { on: true });
    expect(second.url).not.toBe(first.url);
  });

  it("says so when Tailscale is missing, and stays off", async () => {
    await start(async () => null);
    expect(await post("/api/remote", { on: true })).toEqual({ on: false, problem: NO_TAILSCALE });
    expect(readSecret(fireflyHome(home, "firefly"))).toBeNull();
  });

  it("passes on the page that turns Funnel on, and stays off", async () => {
    await start();
    funnel = "not enabled";
    const info = await post("/api/remote", { on: true });
    expect(info.on).toBe(false);
    expect(info.fix).toBe("https://login.tailscale.com/f/funnel?node=abc");
    expect(await get("/api/remote")).toEqual({ on: false });
  });

  it("keeps the same link across a restart and a rename, and drops it on delete", async () => {
    await start();
    await post("/api/fireflies", { name: "work" });
    const info = await post("/api/remote?firefly=work", { on: true });
    await server.close();
    links.clear();
    await start();
    await expect.poll(() => links.size).toBe(1);
    expect(await get("/api/remote?firefly=work")).toEqual(info);
    await connect(behind(info.url));

    await fetch(`${server.url}/api/fireflies/work`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "job" }) });
    expect(await get("/api/remote?firefly=job")).toEqual(info);
    await connect(behind(info.url));

    await fetch(`${server.url}/api/fireflies/job`, { method: "DELETE" });
    expect(links.size).toBe(0);
  });
});
