import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { statsFile } from "./memory.js";
import { startServer } from "./server.js";
import { GlobalStats } from "./stats.js";

let home: string;
/** Stands in for the global counter: records what firefly would have sent. */
let sent: Array<{ url: string; headers: Record<string, string>; body: unknown }>;
let online: boolean;
let total: number;

const fakeFetch = async (url: string, init: RequestInit): Promise<Response> => {
  if (!online) throw new Error("offline");
  const body = JSON.parse(String(init.body)) as { enlightened: number };
  sent.push({ url, headers: init.headers as Record<string, string>, body });
  total += body.enlightened;
  return new Response(JSON.stringify({ enlightened: total }), { status: 200 });
};

/** A report of enlightens alone. */
const only = (enlightened: number) => ({ enlightened, remembered: 0, forgotten: 0, dreams: 0 });

const make = (enabled = true) =>
  new GlobalStats({ file: statsFile(home), enabled, endpoint: "https://stats.example/rpc", key: "k", fetch: fakeFetch });

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-stats-"));
  sent = [];
  online = true;
  total = 100;
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("global counts", () => {
  it("sends four numbers and nothing else", async () => {
    const stats = make();
    stats.count();
    stats.count();
    stats.count();
    await stats.flush();

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://stats.example/rpc/report_firefly");
    // The whole report: four counts. No paths, names, ids or versions.
    expect(sent[0]!.body).toEqual(only(3));
    expect(Object.keys(sent[0]!.headers).sort()).toEqual(["apikey", "content-type"]);
    expect(stats.waiting).toBe(0);
    expect(stats.total).toBe(103);
  });

  it("keeps the four counts apart", async () => {
    const stats = make();
    stats.count();
    stats.count("remembered");
    stats.count("remembered");
    stats.count("forgotten");
    stats.count("dreams");
    expect(stats.waitingByKind).toEqual({ enlightened: 1, remembered: 2, forgotten: 1, dreams: 1 });
    expect(make().waitingByKind).toEqual({ enlightened: 1, remembered: 2, forgotten: 1, dreams: 1 }); // kept across a restart
    await stats.flush();
    expect(sent.map((s) => s.body)).toEqual([{ enlightened: 1, remembered: 2, forgotten: 1, dreams: 1 }]);
    expect(stats.waitingByKind).toEqual(only(0));
  });

  it("sends nothing when there is nothing to report", async () => {
    await make().flush();
    expect(sent).toEqual([]);
  });

  it("sends nothing at all when turned off", async () => {
    const stats = make(false);
    stats.count();
    await stats.flush();
    await stats.stop();
    expect(sent).toEqual([]);
    expect(fs.existsSync(statsFile(home))).toBe(false);
  });

  it("keeps the count while offline and across restarts, then sends it once", async () => {
    online = false;
    const first = make();
    first.count();
    first.count();
    await first.flush();
    expect(first.waiting).toBe(2);

    const second = make(); // firefly restarted
    expect(second.waiting).toBe(2);
    second.count();
    online = true;
    await second.flush();
    expect(sent.map((s) => s.body)).toEqual([only(3)]);
    expect(make().waiting).toBe(0);
  });

  it("sends a large backlog in pieces the counter accepts", async () => {
    fs.writeFileSync(statsFile(home), JSON.stringify({ pending: 12001 }));
    const stats = make();
    await stats.flush();
    expect(sent.map((s) => (s.body as { enlightened: number }).enlightened)).toEqual([5000, 5000, 2001]);
    expect(stats.waiting).toBe(0);
  });

  it("adds enlightens from before counting began, once", async () => {
    const earlier = ["2026-11-29T05:00:00.000Z", "2026-11-29T05:01:00.000Z", "2026-11-29T05:02:00.000Z"];
    const stats = make();
    expect(stats.countPast(earlier)).toBe(3);
    stats.count(); // a new one, counted as it happens
    await stats.flush();
    expect(sent.map((s) => s.body)).toEqual([only(4)]);

    // Never again: not on the next start, and not with a longer log.
    expect(stats.countPast(earlier)).toBe(0);
    expect(make().countPast([...earlier, "2026-11-29T05:03:00.000Z"])).toBe(0);
    await make().flush();
    expect(sent).toHaveLength(1);
  });

  it("does not count twice what an earlier counting version already counted", () => {
    // An install on the first counting version: it has counted before, but never looked back.
    const before = new Date(Date.now() - 60_000).toISOString();
    fs.writeFileSync(statsFile(home), JSON.stringify({ pending: 0 }));
    const after = new Date(Date.now() + 60_000).toISOString();
    expect(make().countPast([before, before, after])).toBe(2);
  });

  it("adds nothing from the past when the count is off", () => {
    expect(make(false).countPast(["2026-11-29T05:00:00.000Z"])).toBe(0);
  });

  it("picks up past enlightens from the activity log when firefly starts", async () => {
    const options = { enabled: true, endpoint: "https://stats.example/rpc", key: "k", fetch: fakeFetch };
    // A first run with the count off leaves two enlightens in the log, uncounted.
    const quiet = await startServer({ home, port: 0 });
    const agent = new Client({ name: "agent", version: "1" });
    await agent.connect(new StreamableHTTPClientTransport(new URL(quiet.mcpUrl)));
    await agent.callTool({ name: "enlighten", arguments: { path: "peripheral" } });
    await agent.callTool({ name: "enlighten", arguments: { path: "CORE.md" } });
    await agent.close();
    await quiet.close();
    expect(sent).toEqual([]);

    const counting = await startServer({ home, port: 0, stats: options });
    expect(counting.stats.waiting).toBe(2);
    await counting.close();
    expect(sent.map((s) => s.body)).toEqual([only(2)]);

    const again = await startServer({ home, port: 0, stats: options });
    expect(again.stats.waiting).toBe(0);
    await again.close();
    expect(sent).toHaveLength(1);
  });

  it("counts what is enlightened, remembered and forgotten through the server, each on its own", async () => {
    const server = await startServer({
      home,
      port: 0,
      stats: { enabled: true, endpoint: "https://stats.example/rpc", key: "k", fetch: fakeFetch },
    });
    const agent = new Client({ name: "agent", version: "1" });
    await agent.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    await agent.callTool({ name: "enlighten", arguments: { path: "peripheral" } });
    await agent.callTool({ name: "enlighten", arguments: { path: "CORE.md" } });
    await agent.callTool({ name: "remember", arguments: { topic: "peripheral/a.md", content: "x", summary: "a" } });
    await agent.callTool({ name: "enlighten", arguments: { path: "peripheral/nope.md" } }); // fails: not counted
    expect(server.stats.waiting).toBe(2);
    await agent.callTool({ name: "remember", arguments: { topic: "", content: "" } }); // saves nothing: not counted
    await agent.callTool({ name: "forget", arguments: { what: "peripheral/a.md" } });
    await agent.callTool({ name: "forget", arguments: { what: "peripheral/a.md" } }); // already gone: not counted
    expect(server.stats.waitingByKind).toEqual({ enlightened: 2, remembered: 1, forgotten: 1, dreams: 0 });

    await agent.close();
    await server.close(); // stopping firefly reports what is waiting
    expect(sent.map((s) => s.body)).toEqual([{ enlightened: 2, remembered: 1, forgotten: 1, dreams: 0 }]);
  });

  it("is off for a server started without asking for it", async () => {
    const server = await startServer({ home, port: 0 });
    expect(server.stats.enabled).toBe(false);
    const info = (await (await fetch(`${server.url}/api/info`)).json()) as any;
    expect(info.stats).toEqual({ enabled: false, total: null });
    await server.close();
  });
});
