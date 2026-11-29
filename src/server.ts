import { randomUUID } from "node:crypto";
import fs from "node:fs";
import type { Server as HttpServer } from "node:http";
import path from "node:path";
import type { Request, Response } from "express";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { WebSocketServer } from "ws";
import { z } from "zod";
import { connectClaudeCode, connectInfo } from "./connect.js";
import { buildGraph } from "./graph.js";
import {
  extractLinks,
  initMemory,
  linkMemory,
  listFiles,
  resolveLink,
  memoryRoot,
  packageRoot,
  readMemory,
  stateDir,
  writeMemory,
} from "./memory.js";
import { Sessions, type FireflyEvent } from "./sessions.js";
import { MemoryWatcher } from "./watcher.js";

export const DEFAULT_PORT = 7077;
const HOST = "127.0.0.1";
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** The protocol every agent receives on connect: SKILL.md without its header. */
export function loadInstructions(): string {
  const skill = fs.readFileSync(path.join(packageRoot(), "src", "skill", "SKILL.md"), "utf8");
  return skill.replace(/^---\n[\s\S]*?\n---\n+/, "").trim();
}

function packageVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot(), "package.json"), "utf8"));
    return String(pkg.version ?? "0.0.0");
  } catch {
    return "0.0.0";
  }
}

const text = (body: string) => ({ content: [{ type: "text" as const, text: body }] });
const failure = (err: unknown) => ({
  content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
  isError: true,
});

/** One MCP server per agent session, all sharing the same memory folder. */
function createMcpServer(root: string, sessions: Sessions, watcher: MemoryWatcher): McpServer {
  const server = new McpServer(
    { name: "firefly", title: "Firefly", version: packageVersion() },
    { instructions: loadInstructions() },
  );
  // Tool calls arrive with the session they belong to.
  const sessionOf = (extra: { sessionId?: string }) => extra.sessionId ?? "unknown";

  server.registerTool(
    "enlighten",
    {
      title: "Enlighten",
      description:
        "Load one memory. Returns the file's content. A folder path returns that folder's INDEX.md. " +
        'Start every session with enlighten("INDEX.md") then enlighten("CORE.md"), then follow pointers one step at a time.',
      inputSchema: {
        path: z
          .string()
          .describe('Path relative to the memory folder, e.g. "INDEX.md", "peripheral" or "peripheral/auth-system.md".'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ path: target }, extra) => {
      try {
        const result = readMemory(root, target);
        sessions.enlighten(sessionOf(extra), result.path);
        return text(result.content === "" ? `(${result.path} is empty)` : result.content);
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "write",
    {
      title: "Write",
      description:
        "Create or overwrite one memory file with the full new content. " +
        "A new file needs a one-line summary, which Firefly adds to the parent folder's INDEX.md for you. " +
        "Missing folders are created with their own INDEX.md.",
      inputSchema: {
        path: z.string().describe('Path ending in .md, relative to the memory folder, e.g. "peripheral/auth-system.md".'),
        content: z.string().describe("The complete markdown content of the file."),
        summary: z
          .string()
          .optional()
          .describe("One line describing the file. Required when creating a file."),
      },
    },
    async ({ path: target, content, summary }, extra) => {
      try {
        const result = writeMemory(root, target, content, summary);
        watcher.markOwn(result.touched);
        sessions.write(
          sessionOf(extra),
          result.path,
          result.created,
          result.touched.filter((p) => p !== result.path),
        );
        const lines = [`${result.created ? "Created" : "Updated"} ${result.path}.`];
        for (const added of result.indexLines) lines.push(`Added to ${added.index}: ${added.line}`);
        lines.push("", "Content now:", result.content);
        return text(lines.join("\n"));
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "link",
    {
      title: "Link",
      description:
        'Connect two related memories: adds a [[link]] to `to` inside `from`, under a "## Related" heading. ' +
        "Does nothing if the link is already there.",
      inputSchema: {
        from: z.string().describe("Path of the memory that should point to the other."),
        to: z.string().describe("Path of the memory being pointed to."),
      },
    },
    async ({ from, to }, extra) => {
      try {
        const result = linkMemory(root, from, to);
        if (result.added) {
          watcher.markOwn([result.from]);
          sessions.link(sessionOf(extra), result.from, result.to);
        }
        return text(
          result.added
            ? `Linked ${result.from} → ${result.to} (added "${result.line}" under ## Related).`
            : `${result.from} already links to ${result.to}. Nothing changed.`,
        );
      } catch (err) {
        return failure(err);
      }
    },
  );

  return server;
}

export interface RunningServer {
  url: string;
  mcpUrl: string;
  home: string;
  sessions: Sessions;
  close: () => Promise<void>;
}

export async function startServer(opts: { home: string; port?: number }): Promise<RunningServer> {
  const port = opts.port ?? DEFAULT_PORT;
  // Firefly owns its folder: create the starter memory if this is the first run.
  initMemory(opts.home);
  const root = memoryRoot(opts.home);
  const sessions = new Sessions(stateDir(opts.home), root);
  const watcher = new MemoryWatcher(root, (rel, change) => sessions.externalEdit(rel, change));
  await watcher.start();

  // Bound to this machine only, with Host-header checks against DNS rebinding.
  const app = createMcpExpressApp({ host: HOST });

  // A web page on another site must not be able to reach the memory.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !LOCAL_ORIGIN.test(origin)) {
      res.status(403).json({ error: "Firefly only accepts requests from this computer." });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "8mb" }));

  const transports = new Map<string, StreamableHTTPServerTransport>();

  const rpcError = (res: Response, status: number, message: string) =>
    res.status(status).json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });

  app.post("/mcp", async (req: Request, res: Response) => {
    try {
      const sessionId = req.headers["mcp-session-id"];
      const existing = typeof sessionId === "string" ? transports.get(sessionId) : undefined;
      if (existing) {
        await existing.handleRequest(req, res, req.body);
        return;
      }
      if (typeof sessionId === "string") {
        // Unknown session (e.g. Firefly restarted): 404 tells the agent to reconnect.
        rpcError(res, 404, "Session not found. Reconnect to start a new one.");
        return;
      }
      if (!isInitializeRequest(req.body)) {
        rpcError(res, 400, "No session. Send an initialize request first.");
        return;
      }
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          transports.set(id, transport);
        },
      });
      transport.onclose = () => {
        if (transport.sessionId) transports.delete(transport.sessionId);
      };
      const mcp = createMcpServer(root, sessions, watcher);
      // Once the agent has introduced itself, the session exists (all dim).
      mcp.server.oninitialized = () => {
        if (transport.sessionId) {
          sessions.start(transport.sessionId, mcp.server.getClientVersion()?.name);
        }
      };
      await mcp.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("Firefly MCP error:", err);
      if (!res.headersSent) rpcError(res, 500, "Internal error.");
    }
  });

  // GET opens the server-to-agent stream; DELETE ends the session.
  const bySession = async (req: Request, res: Response) => {
    const sessionId = req.headers["mcp-session-id"];
    const transport = typeof sessionId === "string" ? transports.get(sessionId) : undefined;
    if (!transport) {
      rpcError(res, typeof sessionId === "string" ? 404 : 400, "Session not found.");
      return;
    }
    await transport.handleRequest(req, res);
  };
  app.get("/mcp", bySession);
  app.delete("/mcp", bySession);

  // Read-only views of the map's data, for the UI.
  app.get("/api/graph", (_req, res) => {
    res.json(buildGraph(root));
  });
  app.get("/api/sessions", (_req, res) => {
    res.json({ latest: sessions.latest()?.id ?? null, sessions: sessions.list() });
  });
  app.get("/api/sessions/:id", (req, res) => {
    const id = String(req.params.id);
    const state = sessions.state(id);
    if (!state) {
      res.status(404).json({ error: "No such session." });
      return;
    }
    res.json({ ...state, log: sessions.events(id) });
  });

  // The reader's view of one memory. Reading here is not an enlighten: it lights nothing.
  app.get("/api/file", (req, res) => {
    try {
      const file = readMemory(root, String(req.query.path ?? ""));
      const files = listFiles(root);
      const links: Record<string, string | null> = {};
      for (const link of extractLinks(file.content)) {
        const resolved = resolveLink(link, files);
        links[link] = resolved.ok ? resolved.path : null;
      }
      res.json({ ...file, links });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Connecting an agent.
  app.get("/api/connect", (_req, res) => {
    res.json(connectInfo(`${url}/mcp`));
  });
  app.post("/api/connect/claude-code", async (_req, res) => {
    res.json(await connectClaudeCode(`${url}/mcp`));
  });

  // The map: the built UI if it is there, otherwise a plain status page.
  let url = "";
  const uiDir = path.join(packageRoot(), "ui", "dist");
  if (fs.existsSync(path.join(uiDir, "index.html"))) {
    app.use(express.static(uiDir));
  } else {
    app.get("/", (_req, res) => {
      res.type("html").send(placeholderPage(`${url}/mcp`, root));
    });
  }

  const http = await new Promise<HttpServer>((resolve, reject) => {
    const listening = app.listen(port, HOST, () => resolve(listening));
    listening.once("error", reject);
  });
  // Live events for the map. Only pages served from this computer may listen.
  const live = new WebSocketServer({
    server: http,
    path: "/ws",
    verifyClient: ({ origin, req }: { origin?: string; req: { headers: { host?: string } } }) =>
      (!origin || LOCAL_ORIGIN.test(origin)) && LOCAL_HOST.test(req.headers.host ?? ""),
  });
  const broadcast = (event: FireflyEvent) => {
    const message = JSON.stringify({ event });
    for (const client of live.clients) {
      if (client.readyState === client.OPEN) client.send(message);
    }
  };
  sessions.on("event", broadcast);

  const address = http.address();
  url = `http://localhost:${typeof address === "object" && address ? address.port : port}`;

  return {
    url,
    mcpUrl: `${url}/mcp`,
    home: opts.home,
    sessions,
    close: async () => {
      await watcher.stop();
      sessions.off("event", broadcast);
      for (const client of live.clients) client.terminate();
      live.close();
      await Promise.all([...transports.values()].map((t) => t.close().catch(() => {})));
      await new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      });
    },
  };
}

/** Stand-in for the map, which arrives in a later milestone. */
function placeholderPage(mcpUrl: string, root: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Firefly</title>
<style>
  body{background:#0B0B0F;color:#d8d8de;font:15px/1.6 system-ui,sans-serif;max-width:40rem;margin:12vh auto;padding:0 1.5rem}
  h1{color:#FFB347;font-weight:600;margin:0}
  p.tag{margin:.2rem 0 2rem;color:#8a8a96;font-style:italic}
  code{background:#17171d;padding:.15rem .4rem;border-radius:4px;color:#FFB347}
  pre{background:#17171d;padding:.8rem 1rem;border-radius:6px;overflow-x:auto}
</style></head><body>
<h1>Firefly</h1><p class="tag">Lighting the path onwards</p>
<p>Firefly is running. The map is not built yet; agents can already connect.</p>
<p>MCP endpoint: <code>${esc(mcpUrl)}</code></p>
<p>Connect Claude Code:</p>
<pre>claude mcp add --transport http firefly ${esc(mcpUrl)}</pre>
<p>Memory folder: <code>${esc(root)}</code></p>
</body></html>`;
}
