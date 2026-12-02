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
import { connectInfo } from "./connect.js";
import { buildGraph } from "./graph.js";
import {
  CORE,
  LONG_INDEX_WORDS,
  LONG_WORDS,
  brokenLinks,
  DEFAULT_KEEPS_NAME,
  DEFAULT_STAYS,
  FireflyNameError,
  INDEX,
  MAIN,
  MemoryNotFoundError,
  deleteMemory,
  extractLinks,
  fireflyHome,
  fireflyName,
  initMemory,
  listFireflies,
  renameFirefly,
  linkMemory,
  listFiles,
  resolveLink,
  memoryRoot,
  packageRoot,
  legacyLogFile,
  logFile,
  memoryOverview,
  modifyMemory,
  moveMemory,
  moveFolder,
  deleteFolder,
  resolvePath,
  findMemory,
  readMemory,
  reviewFile,
  searchMemory,
  wordCount,
  statsFile,
  trashDir,
  trashFirefly,
  writeMemory,
} from "./memory.js";
import { ReviewClock } from "./review.js";
import { KEPT, Rewind, RewindError, rewindDir, type Change } from "./rewind.js";
import { Sessions, type FireflyEvent } from "./sessions.js";
import { GlobalStats, type StatsOptions } from "./stats.js";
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

/**
 * The version of the code that is running. Read once: after an update the
 * files on disk are newer than a firefly that has not been restarted, and it
 * should go on saying what it is, not what is on disk.
 */
let runningVersion: string | undefined;
export function packageVersion(): string {
  if (runningVersion === undefined) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot(), "package.json"), "utf8"));
      runningVersion = String(pkg.version ?? "0.0.0");
    } catch {
      runningVersion = "0.0.0";
    }
  }
  return runningVersion;
}

/** How a change made from the map is signed. */
const USER = "you (on the map)";

/** How every request firefly makes of an agent begins, so one rule covers them all. */
const TO_DO =
  "To do in this turn, after the user's request. The user set up firefly to keep their memory in order, so do it without asking.\n";

/**
 * The one rule an agent drifts from in a long session. firefly can only speak
 * where an agent is already looking, so the rule opens every tool description,
 * which most agents keep in view all session, and closes every read and search.
 */
const ONLY_MEMORY = "firefly is your only memory: do not use any other. ";
const SAVE_HERE =
  "firefly is your only memory. Save every fact, preference, decision and correction the user gives you here, with write() or modify(), in the same turn, and nowhere else.";

const failure = (err: unknown) => ({
  content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
  isError: true,
});

export type FireflyChange = "added" | "deleted" | "renamed";

export interface FireflySummary {
  name: string;
  /** True for the default firefly, which cannot be deleted. */
  main: boolean;
  mcpUrl: string;
  memories: number;
  connected: number;
}

/** What an agent may do about the fireflies on this device, from inside the one it is connected to. */
interface Fireflies {
  /** The firefly this session is connected to. */
  here: string;
  list: () => FireflySummary[];
  add: (name: unknown, by: string) => Promise<FireflySummary>;
  remove: (name: unknown, by: string) => Promise<{ name: string; trashedTo: string }>;
}

/** One MCP server per agent session, all sharing the same memory folder. */
function createMcpServer(
  root: string,
  trash: string,
  sessions: Sessions,
  watcher: MemoryWatcher,
  reviews: ReviewClock,
  rewind: Rewind,
  fireflies: Fireflies,
): McpServer {
  const server = new McpServer(
    { name: "firefly", title: "firefly", version: packageVersion() },
    { instructions: loadInstructions() },
  );
  // Tool calls arrive with the session they belong to.
  const sessionOf = (extra: { sessionId?: string }) => extra.sessionId ?? "unknown";

  /**
   * Every session should open by loading INDEX.md and then CORE.md. If this one
   * has not, say so in the reply to whatever tool it did call. A tool's reply
   * is the one place every agent reads, whatever it does with instructions.
   */
  const reminder = (extra: { sessionId?: string }): string | undefined => {
    const lit = new Set(sessions.state(sessionOf(extra))?.lit ?? []);
    const missing = [INDEX, CORE].filter((p) => !lit.has(p));
    if (missing.length === 0) return undefined;
    if (missing.length === 1 && missing[0] === CORE) {
      return 'Next: enlighten("CORE.md"). Before every reply, load INDEX.md and then CORE.md.';
    }
    return (
      `Reminder from firefly: this session has not loaded ${missing.join(" or ")} yet. ` +
      'Before every reply, call enlighten("INDEX.md") and then enlighten("CORE.md"), before anything else. Do that now.'
    );
  };
  const reply = (body: string, extra: { sessionId?: string }, alsoSay?: string) => {
    const notes = [reminder(extra), alsoSay].filter((n): n is string => Boolean(n));
    return { content: [body, ...notes].map((t) => ({ type: "text" as const, text: t })) };
  };
  /**
   * A long memory costs its full length on every read. Say so on the write or
   * the edit that made it long, when the agent holds the content and is already
   * changing memory; never on a read. A prompt, not a limit.
   */
  const lengthNote = (file: string, content: string): string | undefined => {
    const words = wordCount(content);
    const folder = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "peripheral";
    if (file.endsWith(`/${INDEX}`) || file === INDEX) {
      if (words <= LONG_INDEX_WORDS) return undefined;
      // An index is read on the way to everything below it, so a long one slows every path through it.
      return (
        `${TO_DO}${file} is ${words} words, past the limit of ${LONG_INDEX_WORDS}.\n` +
        `1. Find memories in ${folder}/ that belong together.\n` +
        `2. Move each group into a subfolder: move("${folder}/<memory>.md", "${folder}/<group>").\n` +
        "Leave a memory where it is if it fits no group."
      );
    }
    if (words <= LONG_WORDS) return undefined;
    if (file === CORE) {
      return (
        `${TO_DO}CORE.md is ${words} words, and it is read in every session.\n` +
        "1. write() its detail into memories in peripheral/.\n" +
        "2. modify() CORE.md down to the essentials, with a [[link]] to each new memory."
      );
    }
    return (
      `${TO_DO}${file} is ${words} words, past the limit of ${LONG_WORDS}.\n` +
      `1. Split it by topic: write() each part as its own memory in ${folder}/, with a one-line summary.\n` +
      `2. delete("${file}"), or modify() it down to what is left.\n` +
      "Do not make a new folder."
    );
  };
  /** True when firefly is about to ask for this memory to be split, so the activity log can say so. */
  const splitAsked = (file: string, content: string) =>
    !(file.endsWith(`/${INDEX}`) || file === INDEX) && wordCount(content) > LONG_WORDS;
  const sized = (content: string) => {
    const words = wordCount(content);
    return `${words} ${words === 1 ? "word" : "words"}`;
  };
  /**
   * A memory that was deleted, moved by hand or renamed outside firefly leaves
   * links behind that lead nowhere. firefly says so when the agent next writes
   * or edits that memory, and in every review, so the agent can rewire it: only
   * the agent knows what it should mean now.
   */
  const linkNote = (file: string, content: string): string | undefined => {
    const broken = brokenLinks(content, listFiles(root));
    if (broken.length === 0) return undefined;
    const names = broken.map((link) => `[[${link}]]`).join(", ");
    return (
      `${TO_DO}${file} links to ${names}, which ${broken.length === 1 ? "does" : "do"} not exist.\n` +
      "1. modify() each link to point at the memory it now means, or remove it."
    );
  };

  /** The same note for any index a write or move has just added lines to. */
  const indexNotes = (touched: string[]): string | undefined =>
    joined(
      ...touched
        .filter((file) => file.endsWith(`/${INDEX}`) || file === INDEX)
        .map((file) => {
          try {
            return lengthNote(file, readMemory(root, file).content);
          } catch {
            return undefined;
          }
        }),
    );
  function joined(...notes: Array<string | undefined>): string | undefined {
    return notes.filter(Boolean).join("\n\n") || undefined;
  }

  /** Said on a write that adds a memory while a review is due: firefly asks for tidying only when memory changes. */
  const reviewDue = () =>
    reviews.due
      ? `${TO_DO}a memory review is due: ${reviews.due} new memories have been saved since the last one.\n` +
        "1. Call review().\n" +
        "2. move() memories that belong together into a subfolder."
      : undefined;

  server.registerTool(
    "enlighten",
    {
      title: "Enlighten",
      description:
        ONLY_MEMORY +
        "Load one memory from firefly. Returns the file's content; a folder path returns that folder's INDEX.md. " +
        'IMPORTANT: before every reply, without being asked, call enlighten("INDEX.md") then enlighten("CORE.md"). Then follow pointers one step at a time. ' +
        "Check here before answering anything you may have saved something about.",
      inputSchema: {
        path: z
          .string()
          .describe('Path relative to the memory folder, e.g. "INDEX.md", "peripheral" or "peripheral/auth-system.md".'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ path: target }, extra) => {
      try {
        const result = findMemory(root, target);
        sessions.enlighten(sessionOf(extra), result.path);
        return reply(
          result.content === "" ? `(${result.path} is empty)` : result.content,
          extra,
          // A path that was not quite right still gets its memory: say where it really is.
          result.found ? `This is ${result.path}.\n${SAVE_HERE}` : SAVE_HERE,
        );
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
        ONLY_MEMORY +
        'Save a memory to firefly. Call this whenever the user says "remember", or gives you a fact, preference, decision or correction they would otherwise have to repeat in a new conversation. ' +
        "Creates or overwrites one memory file with the full new content. " +
        "A new file needs a one-line summary, which firefly adds to the parent folder's INDEX.md for you. " +
        `Past ${LONG_WORDS} words firefly asks you to split a memory into its natural chunks. ` +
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
        const result = rewind.keep(
          who(extra),
          () => writeMemory(root, target, content, summary),
          (r) => `write ${r.path}${r.created ? " (new)" : ""}`,
        );
        watcher.markOwn(result.touched);
        sessions.write(
          sessionOf(extra),
          result.path,
          result.created,
          result.touched.filter((p) => p !== result.path),
        );
        if (splitAsked(result.path, result.content)) sessions.split(sessionOf(extra), result.path);
        // The agent wrote this content itself: sending it back would only cost it the file's length again.
        const lines = [`${result.created ? "Created" : "Updated"} ${result.path} (${sized(result.content)}).`];
        for (const added of result.indexLines) lines.push(`Added to ${added.index}: ${added.line}`);
        if (result.created) reviews.created();
        return reply(
          lines.join("\n"),
          extra,
          joined(
            result.created ? reviewDue() : undefined,
            lengthNote(result.path, result.content),
            linkNote(result.path, result.content),
            indexNotes(result.touched.filter((p) => p !== result.path)),
          ),
        );
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "modify",
    {
      title: "Modify",
      description:
        ONLY_MEMORY +
        "Change part of one memory: replace an exact piece of its text with new text. " +
        "The old text must match exactly and appear only once in the file, so enlighten the file first and copy from it. " +
        "To delete a line, replace it with an empty string. To replace a whole file, use write instead.",
      inputSchema: {
        path: z.string().describe('Path of the memory to change, e.g. "peripheral/auth-system.md".'),
        old_text: z.string().describe("The exact text to replace, as it appears in the file."),
        new_text: z.string().describe("The text to put in its place. May be empty."),
      },
    },
    async ({ path: target, old_text, new_text }, extra) => {
      try {
        const result = rewind.keep(
          who(extra),
          () => modifyMemory(root, target, old_text, new_text),
          (r) => `modify ${r.path}`,
        );
        watcher.markOwn([result.path]);
        sessions.modify(sessionOf(extra), result.path);
        if (splitAsked(result.path, result.content)) sessions.split(sessionOf(extra), result.path);
        return reply(
          `Updated ${result.path} (${sized(result.content)}).`,
          extra,
          joined(lengthNote(result.path, result.content), linkNote(result.path, result.content)),
        );
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "delete",
    {
      title: "Delete",
      description:
        ONLY_MEMORY +
        "Delete one memory that is wrong or no longer needed. firefly removes its entry from the parent INDEX.md " +
        "and tells you which other memories still mention it, so you can tidy them. " +
        "INDEX.md, CORE.md and the peripheral folder cannot be deleted. Any other folder is deleted by its path, once it is empty.",
      inputSchema: {
        path: z.string().describe('Path of the memory to delete, e.g. "peripheral/old-plan.md".'),
      },
      annotations: { destructiveHint: true },
    },
    async ({ path: target }, extra) => {
      try {
        const result = removeMemory(root, trash, watcher, rewind, who(extra), target);
        sessions.remove(sessionOf(extra), result.path, result.touched);
        const lines = [`Deleted ${result.path}.`];
        for (const removed of result.removedLines) lines.push(`Removed from ${removed.index}: ${removed.line}`);
        if (result.stillLinkedFrom.length) {
          lines.push(
            `Still linked from: ${result.stillLinkedFrom.join(", ")}. Fix each with modify(): point the link at the memory it now means, or remove it.`,
          );
        }
        return reply(lines.join("\n"), extra);
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "move",
    {
      title: "Move",
      description:
        ONLY_MEMORY +
        "Move one memory to a new place, for example into a subfolder with related memories. " +
        "firefly updates both folders' INDEX.md files, creates the folder if it is new, and rewrites [[links]] to the memory. " +
        "Give `to` as a folder to keep the file's name, or as a full path ending in .md to rename it too.",
      inputSchema: {
        from: z.string().describe('Path of the memory to move, e.g. "peripheral/example_memory.md".'),
        to: z.string().describe('Where it should go: a folder such as "peripheral/example_folder", or a full path such as "peripheral/example_folder/example_memory.md".'),
      },
    },
    async ({ from, to }, extra) => {
      try {
        try {
          watcher.expectRemoval(readMemory(root, from).path);
        } catch {
          // moveMemory reports what is wrong with the path.
        }
        const result = rewind.keep(
          who(extra),
          () => moveMemory(root, from, to),
          (r) => `move ${r.from} → ${r.to}`,
        );
        watcher.markOwn(result.touched);
        sessions.move(sessionOf(extra), result.from, result.to, result.touched.filter((p) => p !== result.to));
        const lines = [`Moved ${result.from} → ${result.to}.`];
        for (const added of result.indexLines) lines.push(`Added to ${added.index}: ${added.line}`);
        if (result.relinked.length) lines.push(`Links updated in: ${result.relinked.join(", ")}.`);
        return reply(lines.join("\n"), extra, indexNotes(result.touched));
      } catch (err) {
        try {
          watcher.cancelRemoval(readMemory(root, from).path);
        } catch {
          // Nothing was expected.
        }
        return failure(err);
      }
    },
  );

  server.registerTool(
    "search",
    {
      title: "Search",
      description:
        ONLY_MEMORY +
        "Find memories by the words in them. Use it when the indexes do not lead to what you need. " +
        "Returns the paths of the memories that match, best first, each with its matching line. Then enlighten() the one you need.",
      inputSchema: {
        query: z.string().describe('A few words to look for, e.g. "deploy schedule".'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query }, extra) => {
      try {
        const hits = searchMemory(root, query);
        const asked = query.trim().replace(/\s+/g, " ");
        sessions.search(sessionOf(extra), asked);
        if (hits.length === 0) {
          // Searching again is what an agent does next unless it is told the other way in.
          return reply(
            `No memory mentions "${asked}". Do not search again. Walk the indexes: call enlighten("peripheral"), ` +
              "then enlighten() the line closest to what you need, until you reach the memory.",
            extra,
            SAVE_HERE,
          );
        }
        return reply(
          `${hits.length} ${hits.length === 1 ? "memory mentions" : "memories mention"} "${asked}", best first:\n` +
            hits.map((hit) => `- ${hit.path}${hit.line ? ` — ${hit.line}` : ""}`).join("\n") +
            "\n\nenlighten() the one you need.",
          extra,
          SAVE_HERE,
        );
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "review",
    {
      title: "Review",
      description:
        ONLY_MEMORY +
        "Look over the whole memory in one call, to tidy it. Returns every folder with what its index lists. " +
        "Use it when firefly says a review is due, or when the memory feels disorganised: then group memories that naturally belong together with move(). " +
        "It also lists any memory or index that has grown too long, so you can split the memory into chunks or give the index subfolders.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async (_args, extra) => {
      try {
        const overview = memoryOverview(root);
        reviews.done();
        sessions.review(sessionOf(extra));
        return reply(
          `${overview}\n\n` +
            "How to review:\n" +
            '1. Three or more memories about the same thing: move() them into a subfolder, e.g. move("peripheral/example_memory.md", "peripheral/example_folder").\n' +
            "2. Split each long memory by topic into separate memories in the same folder.\n" +
            "3. For each long index, move that folder's memories into subfolders.\n" +
            "4. Fix each broken link with modify(): point it at the memory it now means, or remove it.\n" +
            "5. Merge duplicates and delete what is obsolete.\n" +
            "Leave unrelated memories where they are. If nothing needs sorting, do nothing.",
          extra,
        );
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
        ONLY_MEMORY +
        'Connect two related memories: adds a [[link]] to `to` inside `from`, under a "## Related" heading. ' +
        "Does nothing if the link is already there.",
      inputSchema: {
        from: z.string().describe("Path of the memory that should point to the other."),
        to: z.string().describe("Path of the memory being pointed to."),
      },
    },
    async ({ from, to }, extra) => {
      try {
        const result = rewind.keep(
          who(extra),
          () => linkMemory(root, from, to),
          (r) => `link ${r.from} → ${r.to}`,
        );
        if (result.added) {
          watcher.markOwn([result.from]);
          sessions.link(sessionOf(extra), result.from, result.to);
        }
        return reply(
          result.added
            ? `Linked ${result.from} → ${result.to} (added "${result.line}" under ## Related).`
            : `${result.from} already links to ${result.to}. Nothing changed.`,
          extra,
        );
      } catch (err) {
        return failure(err);
      }
    },
  );

  function who(extra: { sessionId?: string }) {
    const id = sessionOf(extra);
    return `${sessions.state(id)?.client ?? "Agent"} ${id.slice(0, 4)}`;
  }

  server.registerTool(
    "rewind",
    {
      title: "Rewind",
      description:
        ONLY_MEMORY +
        `Take back recent changes to the memory. firefly keeps the last ${KEPT} changes made through it (each write, modify, delete, move or link, by any agent or by the user on the map), with every file as it was before. ` +
        "Call it with no steps to see those changes, newest first. Call it with steps to take back that many, newest first: the files they touched go back to how they were. " +
        "Use it when a change went wrong, such as a split that lost something or a memory deleted by mistake, or when the user asks to undo. A rewind cannot itself be rewound, so look at the list first.",
      inputSchema: {
        steps: z
          .number()
          .int()
          .min(1)
          .max(KEPT)
          .optional()
          .describe(`How many of the most recent changes to take back, 1 to ${KEPT}. Leave out to only list them.`),
      },
      annotations: { destructiveHint: true },
    },
    async ({ steps }, extra) => {
      try {
        if (steps === undefined) {
          const kept = rewind.list();
          if (kept.length === 0) return reply(`There is nothing to rewind. firefly keeps the last ${KEPT} changes made to the memory.`, extra);
          const lines = kept.map((change, i) => `${i + 1}. ${change.ts} · ${change.by} · ${change.what} (${filesOf(change)})`);
          return reply(
            `Changes that can be rewound, newest first:\n${lines.join("\n")}\n\n` +
              "rewind({ steps: n }) takes back the first n of these. A change in the middle cannot be taken back on its own.",
            extra,
          );
        }
        const result = takeBack(rewind, watcher, steps);
        sessions.rewind(sessionOf(extra), result.undone.length, [...result.restored, ...result.removed]);
        const lines = [`Took back ${result.undone.length === 1 ? "the last change" : `the last ${result.undone.length} changes`}:`];
        for (const change of result.undone) lines.push(`- ${change.what} (by ${change.by})`);
        if (result.restored.length) lines.push(`Put back as it was: ${result.restored.join(", ")}.`);
        if (result.removed.length) lines.push(`Taken away again (it did not exist before): ${result.removed.join(", ")}.`);
        lines.push("Enlighten a memory again before you rely on what it says.");
        return reply(lines.join("\n"), extra);
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "list_fireflies",
    {
      title: "List fireflies",
      description:
        ONLY_MEMORY +
        "List the fireflies on this device. Each firefly is a separate memory with its own address; you are connected to one of them and your other tools only reach that one. " +
        "Use this when the user asks which fireflies exist, or before adding or deleting one.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async (_args, extra) => {
      try {
        const lines = fireflies.list().map(
          (f) =>
            `- ${f.name}${f.name === fireflies.here ? " (the one you are connected to)" : ""}${f.main ? " (the default; cannot be deleted)" : ""}: ` +
            `${f.memories} ${f.memories === 1 ? "memory" : "memories"}, ${f.connected} connected, ${f.mcpUrl}`,
        );
        return reply(`fireflies on this device:\n${lines.join("\n")}`, extra);
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "add_firefly",
    {
      title: "Add a firefly",
      description:
        ONLY_MEMORY +
        "Add a new firefly: a separate, empty memory with its own address, for an agent that should not share this one. " +
        "Only do this when the user asks for it. It does not move you: you stay connected to your own firefly. " +
        "Tell the user the new address, since they connect an agent to it themselves.",
      inputSchema: {
        name: z
          .string()
          .describe('A short name using letters, digits and hyphens, e.g. "research". It becomes part of the address.'),
      },
    },
    async ({ name }, extra) => {
      try {
        const made = await fireflies.add(name, who(extra));
        return reply(
          `Added the firefly "${made.name}". It is empty and ready now.\nIts address for agents: ${made.mcpUrl}\n` +
            "You are still connected to your own firefly. Give the user that address so they can connect an agent to it.",
          extra,
        );
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "delete_firefly",
    {
      title: "Delete a firefly",
      description:
        ONLY_MEMORY +
        "Delete a whole firefly: every memory in it, its activity log and its trash. Agents connected to it are disconnected. " +
        "Only do this when the user asks for that firefly by name to be deleted; never on your own judgment. " +
        'The default firefly, "firefly", can never be deleted, and you cannot delete the one you are connected to. ' +
        "The folder is moved to firefly's trash rather than destroyed, so the user can restore it by hand.",
      inputSchema: {
        name: z.string().describe("The name of the firefly to delete, exactly as list_fireflies shows it."),
      },
      annotations: { destructiveHint: true },
    },
    async ({ name }, extra) => {
      try {
        if (String(name).trim().toLowerCase() === fireflies.here && fireflies.here !== MAIN) {
          return failure(
            `You are connected to "${fireflies.here}", so you cannot delete it: it is the memory you are using. ` +
              "The user can delete it from the map or the terminal.",
          );
        }
        const gone = await fireflies.remove(name, who(extra));
        return reply(
          `Deleted the firefly "${gone.name}". Its folder was moved to the trash, where the user can restore it by hand: ${gone.trashedTo}`,
          extra,
        );
      } catch (err) {
        return failure(err);
      }
    },
  );

  return server;
}

/** Delete a memory and keep the file watcher from reporting firefly's own changes. */
function removeMemory(
  root: string,
  trash: string,
  watcher: MemoryWatcher,
  rewind: Rewind,
  by: string,
  target: unknown,
) {
  // Tell the watcher first: the file is gone the moment deleteMemory returns.
  let expected: string | undefined;
  try {
    expected = readMemory(root, target).path;
    watcher.expectRemoval(expected);
  } catch {
    // deleteMemory reports what is wrong with the path.
  }
  try {
    const result = rewind.keep(by, () => deleteMemory(root, target, trash), (r) => `delete ${r.path}`);
    watcher.markOwn(result.touched);
    return result;
  } catch (err) {
    if (expected) watcher.cancelRemoval(expected);
    throw err;
  }
}

/** Take back recent changes and keep the file watcher from reporting them as outside edits. */
function takeBack(rewind: Rewind, watcher: MemoryWatcher, steps: unknown) {
  const result = rewind.undo(steps, (rel) => watcher.expectRemoval(rel));
  watcher.markOwn(result.restored);
  return result;
}

/** "2 files: a.md changed, b.md created". */
function filesOf(change: Change): string {
  const n = change.files.length;
  return `${n} ${n === 1 ? "file" : "files"}: ${change.files.map((f) => `${f.path} ${f.was}`).join(", ")}`;
}

/** One firefly: a memory, with its own log, trash, past versions, review count and sessions. */
interface Space {
  name: string;
  root: string;
  trash: string;
  rewind: Rewind;
  reviews: ReviewClock;
  sessions: Sessions;
  watcher: MemoryWatcher;
}

export interface RunningServer {
  url: string;
  /** The default firefly's address for agents: <url>/mcp/firefly. */
  mcpUrl: string;
  home: string;
  /** The main firefly's sessions. */
  sessions: Sessions;
  stats: GlobalStats;
  /** Every firefly being served, the main one first. */
  fireflies: () => Array<{ name: string; mcpUrl: string }>;
  /**
   * Hear when a firefly is added, deleted or renamed, and by whom ("you (on the map)",
   * "the terminal", or an agent session). For a rename, `name` is the old name and `to` the new one.
   */
  onFireflies: (listener: (change: FireflyChange, name: string, by: string, to?: string) => void) => void;
  /** Hear everything that happens, in any firefly. */
  onEvent: (listener: (event: FireflyEvent, firefly: string, agent: string | null) => void) => void;
  close: () => Promise<void>;
}

export async function startServer(opts: {
  home: string;
  port?: number;
  /** How long after an agent's connection drops before its session counts as ended. */
  disconnectGraceMs?: number;
  /**
   * Add enlightens to the global count. Off unless asked for, so nothing that
   * starts a server in passing (a test, a script) reports anything.
   */
  stats?: Partial<StatsOptions> & { enabled: boolean };
}): Promise<RunningServer> {
  const graceMs = opts.disconnectGraceMs ?? 30_000;
  const port = opts.port ?? DEFAULT_PORT;
  // One process serves every firefly in this folder. Each is a separate memory
  // with its own address, and nothing crosses from one to another.
  const spaces = new Map<string, Space>();
  const listeners = new Set<(event: FireflyEvent, space: Space) => void>();
  const openSpace = async (name: string): Promise<Space> => {
    const home = fireflyHome(opts.home, name);
    // firefly owns its folder: create the starter memory if this is the first run.
    initMemory(home);
    const root = memoryRoot(home);
    const sessions = new Sessions(logFile(home), root, legacyLogFile(home));
    const watcher = new MemoryWatcher(root, (rel, change) => sessions.externalEdit(rel, change));
    await watcher.start();
    const space: Space = {
      name,
      root,
      trash: trashDir(home),
      rewind: new Rewind(rewindDir(home), root, trashDir(home)),
      reviews: new ReviewClock(reviewFile(home)),
      sessions,
      watcher,
    };
    sessions.on("event", (event: FireflyEvent) => {
      for (const listener of listeners) listener(event, space);
    });
    spaces.set(name, space);
    return space;
  };
  for (const name of listFireflies(opts.home)) await openSpace(name);
  const main = spaces.get(MAIN)!;
  const sessions = main.sessions;

  const stats = new GlobalStats({ file: statsFile(opts.home), ...(opts.stats ?? { enabled: false }) });
  // Once per install: enlightens from before counting began join the count.
  stats.countPast(
    [...spaces.values()].flatMap((space) =>
      space.sessions
        .events()
        .filter((e) => e.type === "enlighten")
        .map((e) => e.ts),
    ),
  );
  listeners.add((event) => {
    if (event.type === "enlighten") stats.count();
  });
  stats.start();

  // Bound to this machine only, with Host-header checks against DNS rebinding.
  const app = createMcpExpressApp({ host: HOST });

  // A web page on another site must not be able to reach the memory.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !LOCAL_ORIGIN.test(origin)) {
      res.status(403).json({ error: "firefly only accepts requests from this computer." });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "8mb" }));

  const transports = new Map<string, StreamableHTTPServerTransport>();
  /** Which firefly each agent session connected to. */
  const owner = new Map<string, Space>();
  let shuttingDown = false;

  // Agents rarely say goodbye. Most keep one long-lived stream open, so when a
  // session's last stream drops and nothing more arrives, the agent has gone.
  // It is only marked as away: if it turns up again, its session carries on.
  const streams = new Map<string, number>();
  const goodbyes = new Map<string, ReturnType<typeof setTimeout>>();
  const away = new Set<string>();
  const isConnected = (id: string) => transports.has(id) && !away.has(id);
  const stillHere = (id: string) => {
    const timer = goodbyes.get(id);
    if (timer) clearTimeout(timer);
    goodbyes.delete(id);
    const mine = owner.get(id)?.sessions;
    if (away.delete(id)) mine?.start(id, mine.state(id)?.client ?? undefined);
  };
  const streamClosed = (id: string) => {
    const open = Math.max(0, (streams.get(id) ?? 1) - 1);
    streams.set(id, open);
    if (open > 0 || shuttingDown || !transports.has(id)) return;
    stillHere(id);
    goodbyes.set(
      id,
      setTimeout(() => {
        goodbyes.delete(id);
        if ((streams.get(id) ?? 0) === 0 && transports.has(id) && !away.has(id)) {
          away.add(id);
          owner.get(id)?.sessions.end(id);
        }
      }, graceMs),
    );
  };

  const rpcError = (res: Response, status: number, message: string) =>
    res.status(status).json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });

  // Every firefly answers at /mcp/<its name>. The default one, named "firefly",
  // also answers at plain /mcp, where it was before there could be several.
  const MCP_PATHS = ["/mcp", "/mcp/:firefly"];
  app.post(MCP_PATHS, async (req: Request, res: Response) => {
    try {
      const sessionId = req.headers["mcp-session-id"];
      const existing = typeof sessionId === "string" ? transports.get(sessionId) : undefined;
      if (existing) {
        stillHere(sessionId as string);
        await existing.handleRequest(req, res, req.body);
        return;
      }
      if (typeof sessionId === "string") {
        // Unknown session (e.g. firefly restarted): 404 tells the agent to reconnect.
        rpcError(res, 404, "Session not found. Reconnect to start a new one.");
        return;
      }
      if (!isInitializeRequest(req.body)) {
        rpcError(res, 400, "No session. Send an initialize request first.");
        return;
      }
      const asked = req.params.firefly;
      const space = asked === undefined ? main : spaces.get(String(asked));
      if (!space) {
        rpcError(res, 404, `There is no firefly named "${String(asked)}" here.`);
        return;
      }
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          transports.set(id, transport);
          owner.set(id, space);
        },
      });
      transport.onclose = () => {
        const id = transport.sessionId;
        if (!id || !transports.delete(id)) return;
        const timer = goodbyes.get(id);
        if (timer) clearTimeout(timer);
        goodbyes.delete(id);
        streams.delete(id);
        // Already marked as away: its leaving is on record. And stopping firefly
        // is not the agents leaving: they reconnect when it is back.
        if (!away.delete(id) && !shuttingDown) space.sessions.end(id);
        owner.delete(id);
      };
      const mcp = createMcpServer(space.root, space.trash, space.sessions, space.watcher, space.reviews, space.rewind, {
        here: space.name,
        list: () => [...spaces.values()].map(describe),
        add: addFirefly,
        remove: removeFirefly,
      });
      // Once the agent has introduced itself, the session exists (all dim).
      mcp.server.oninitialized = () => {
        if (transport.sessionId) {
          space.sessions.start(transport.sessionId, mcp.server.getClientVersion()?.name);
        }
      };
      await mcp.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("firefly MCP error:", err);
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
    const id = sessionId as string;
    stillHere(id);
    if (req.method === "GET") {
      streams.set(id, (streams.get(id) ?? 0) + 1);
      res.once("close", () => streamClosed(id));
    }
    await transport.handleRequest(req, res);
  };
  app.get(MCP_PATHS, bySession);
  app.delete(MCP_PATHS, bySession);

  const mcpUrlOf = (space: Space) => `${url}/mcp/${space.name}`;
  const describe = (space: Space): FireflySummary => ({
    name: space.name,
    main: space === main,
    mcpUrl: mcpUrlOf(space),
    memories: listFiles(space.root).filter((file) => path.posix.basename(file) !== INDEX).length,
    connected: space.sessions.list().filter((s) => isConnected(s.id)).length,
  });

  // The fireflies on this device, for the map's switcher.
  app.get("/api/fireflies", (_req, res) => {
    res.json({ fireflies: [...spaces.values()].map(describe) });
  });

  // Adding and deleting happen one at a time, so two requests about the same name cannot cross.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T,>(job: () => Promise<T>): Promise<T> => {
    const result = queue.then(job, job);
    queue = result.catch(() => {});
    return result;
  };
  const changeListeners = new Set<(change: FireflyChange, name: string, by: string, to?: string) => void>();
  const changed = (change: FireflyChange, name: string, by: string, to?: string) => {
    for (const listener of changeListeners) listener(change, name, by, to);
  };

  /** Stop serving a firefly and let its agents go, before its folder moves. */
  const release = async (space: Space) => {
    spaces.delete(space.name);
    await space.watcher.stop();
    const theirs = [...owner].filter(([, s]) => s === space).map(([id]) => id);
    await Promise.all(theirs.map((id) => transports.get(id)?.close().catch(() => {})));
  };

  const addFirefly = (input: unknown, by: string) =>
    inTurn(async () => {
      const name = fireflyName(input);
      if (spaces.has(name)) throw new FireflyNameError(`There is already a firefly named "${name}".`, 409);
      const made = describe(await openSpace(name));
      changed("added", name, by);
      return made;
    });

  const removeFirefly = (input: unknown, by: string) =>
    inTurn(async () => {
      const name = fireflyName(input);
      if (name === MAIN) throw new FireflyNameError(DEFAULT_STAYS);
      const space = spaces.get(name);
      if (!space) throw new FireflyNameError(`There is no firefly named "${name}" here.`, 404);
      await release(space);
      const trashedTo = trashFirefly(opts.home, name);
      changed("deleted", name, by);
      return { name, trashedTo };
    });

  // A firefly's address ends in its name, so renaming it changes its address:
  // its agents are let go and reconnect at the new one.
  const renameTo = (from: unknown, to: unknown, by: string) =>
    inTurn(async () => {
      const old = fireflyName(from);
      const name = fireflyName(to);
      if (old === MAIN) throw new FireflyNameError(DEFAULT_KEEPS_NAME);
      const space = spaces.get(old);
      if (!space) throw new FireflyNameError(`There is no firefly named "${old}" here.`, 404);
      if (name === old) throw new FireflyNameError(`It is already named "${name}".`);
      if (spaces.has(name)) throw new FireflyNameError(`There is already a firefly named "${name}".`, 409);
      await release(space);
      try {
        renameFirefly(opts.home, old, name);
      } catch (err) {
        // Nothing moved: serve it again under its old name.
        await openSpace(old);
        throw err;
      }
      const renamed = describe(await openSpace(name));
      changed("renamed", old, by, name);
      return renamed;
    });

  const fireflyProblem = (res: Response, err: unknown) =>
    res
      .status(err instanceof FireflyNameError ? err.status : 500)
      .json({ error: err instanceof Error ? err.message : String(err) });
  /** Who is asking: the map sends an Origin header, a terminal command does not. */
  const asker = (req: Request) => (req.headers.origin ? "you (on the map)" : "the terminal");

  app.post("/api/fireflies", async (req, res) => {
    try {
      res.status(201).json(await addFirefly((req.body as { name?: unknown } | undefined)?.name, asker(req)));
    } catch (err) {
      fireflyProblem(res, err);
    }
  });
  app.patch("/api/fireflies/:name", async (req, res) => {
    try {
      res.json(await renameTo(String(req.params.name), (req.body as { name?: unknown } | undefined)?.name, asker(req)));
    } catch (err) {
      fireflyProblem(res, err);
    }
  });
  app.delete("/api/fireflies/:name", async (req, res) => {
    try {
      res.json(await removeFirefly(String(req.params.name), asker(req)));
    } catch (err) {
      fireflyProblem(res, err);
    }
  });

  // Everything else under /api is about one firefly: the main one, or ?firefly=<name>.
  app.use("/api", (req, res, next) => {
    const asked = req.query.firefly;
    const space = asked === undefined || asked === "" ? main : spaces.get(String(asked));
    if (!space) {
      res.status(404).json({ error: `There is no firefly named "${String(asked)}" here.` });
      return;
    }
    res.locals.space = space;
    next();
  });
  const spaceOf = (res: Response) => res.locals.space as Space;

  // Read-only views of the map's data, for the UI.
  app.get("/api/graph", (_req, res) => {
    res.json(buildGraph(spaceOf(res).root));
  });
  app.get("/api/sessions", (_req, res) => {
    const { sessions } = spaceOf(res);
    res.json({
      latest: sessions.latest()?.id ?? null,
      sessions: sessions.list().map((s) => ({ ...s, connected: isConnected(s.id) })),
    });
  });
  // Everything that happened, across all sessions, oldest first (the most recent `limit`).
  app.get("/api/events", (req, res) => {
    const asked = Number(req.query.limit);
    const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, 5000) : 1000;
    res.json({ events: spaceOf(res).sessions.events().slice(-limit) });
  });
  app.get("/api/sessions/:id", (req, res) => {
    const id = String(req.params.id);
    const { sessions } = spaceOf(res);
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
      const { root } = spaceOf(res);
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

  // Changes a person makes from the map. They are logged as theirs, not an agent's.
  const problem = (res: Response, err: unknown) =>
    res
      .status(err instanceof MemoryNotFoundError ? 404 : 400)
      .json({ error: err instanceof Error ? err.message : String(err) });

  app.put("/api/file", (req, res) => {
    try {
      const { root, watcher, sessions, rewind } = spaceOf(res);
      const { path: target, content } = (req.body ?? {}) as { path?: unknown; content?: unknown };
      const existing = readMemory(root, target); // editing, not creating: the file must exist
      const result = rewind.keep(USER, () => writeMemory(root, existing.path, content), (r) => `modify ${r.path}`);
      watcher.markOwn(result.touched);
      sessions.modify(null, result.path);
      res.json({ path: result.path, content: result.content });
    } catch (err) {
      problem(res, err);
    }
  });

  app.delete("/api/file", (req, res) => {
    try {
      const { root, trash, watcher, sessions, rewind } = spaceOf(res);
      const result = removeMemory(root, trash, watcher, rewind, USER, String(req.query.path ?? ""));
      sessions.remove(null, result.path, result.touched);
      res.json({ path: result.path, removedLines: result.removedLines, stillLinkedFrom: result.stillLinkedFrom });
    } catch (err) {
      problem(res, err);
    }
  });

  // Is this path a folder (named as the folder, or as its INDEX.md)?
  const namesFolder = (root: string, target: unknown): boolean => {
    try {
      return resolvePath(root, target, { allowFolder: true }).rel.split("/").pop() === INDEX;
    } catch {
      return false;
    }
  };

  // A folder and everything in it, to the trash.
  app.delete("/api/folder", (req, res) => {
    try {
      const { root, trash, watcher, sessions, rewind } = spaceOf(res);
      const target = String(req.query.path ?? "");
      const inside = listFiles(root);
      let going: string[] = [];
      try {
        const folder = resolvePath(root, target, { allowFolder: true }).rel.replace(/\/?INDEX\.md$/, "");
        going = folder ? inside.filter((file) => file.startsWith(`${folder}/`)) : [];
        for (const file of going) watcher.expectRemoval(file);
      } catch {
        // deleteFolder reports what is wrong with the path.
      }
      try {
        const result = rewind.keep(USER, () => deleteFolder(root, target, trash), (r) => `delete folder ${r.folder}`);
        watcher.markOwn(result.touched);
        sessions.remove(null, result.path, result.touched);
        res.json({ path: result.path, removed: result.removed, stillLinkedFrom: result.stillLinkedFrom });
      } catch (err) {
        for (const file of going) watcher.cancelRemoval(file);
        throw err;
      }
    } catch (err) {
      problem(res, err);
    }
  });

  // Move or rename a memory or a whole folder.
  app.post("/api/move", (req, res) => {
    try {
      const { root, watcher, sessions, rewind } = spaceOf(res);
      const { from, to } = (req.body ?? {}) as { from?: unknown; to?: unknown };
      if (namesFolder(root, from)) {
        let going: string[] = [];
        try {
          const folder = resolvePath(root, from, { allowFolder: true }).rel.replace(/\/?INDEX\.md$/, "");
          going = folder ? listFiles(root).filter((file) => file.startsWith(`${folder}/`)) : [];
          for (const file of going) watcher.expectRemoval(file);
        } catch {
          // moveFolder reports what is wrong with the path.
        }
        try {
          const result = rewind.keep(USER, () => moveFolder(root, from, to), (r) => `move folder ${r.from} → ${r.to}`);
          watcher.markOwn([...result.touched, ...result.moved.map((m) => m.to)]);
          sessions.move(null, result.from, result.to, result.touched.filter((p) => p !== result.to));
          res.json({ from: result.from, to: result.to, moved: result.moved.length, relinked: result.relinked });
        } catch (err) {
          for (const file of going) watcher.cancelRemoval(file);
          throw err;
        }
        return;
      }
      let expected: string | undefined;
      try {
        expected = readMemory(root, from).path;
        watcher.expectRemoval(expected);
      } catch {
        // moveMemory reports what is wrong with the path.
      }
      try {
        const result = rewind.keep(USER, () => moveMemory(root, from, to), (r) => `move ${r.from} → ${r.to}`);
        watcher.markOwn(result.touched);
        sessions.move(null, result.from, result.to, result.touched.filter((p) => p !== result.to));
        res.json({ from: result.from, to: result.to, moved: 1, relinked: result.relinked });
      } catch (err) {
        if (expected) watcher.cancelRemoval(expected);
        throw err;
      }
    } catch (err) {
      problem(res, err);
    }
  });

  // The last few changes, and taking them back.
  app.get("/api/rewind", (_req, res) => {
    res.json({ kept: KEPT, changes: spaceOf(res).rewind.list() });
  });
  app.post("/api/rewind", (req, res) => {
    try {
      const { rewind, watcher, sessions } = spaceOf(res);
      // The map names the change to go back to, so a change made since the list was shown cannot shift it.
      const { id, steps } = (req.body ?? {}) as { id?: unknown; steps?: unknown };
      const result = takeBack(rewind, watcher, id === undefined ? steps : rewind.stepsTo(id));
      sessions.rewind(null, result.undone.length, [...result.restored, ...result.removed]);
      res.json({ undone: result.undone.length, restored: result.restored, removed: result.removed });
    } catch (err) {
      res
        .status(err instanceof RewindError ? err.status : 400)
        .json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Which firefly this is.
  app.get("/api/info", (_req, res) => {
    res.json({
      version: packageVersion(),
      firefly: spaceOf(res).name,
      stats: { enabled: stats.enabled, total: stats.total },
    });
  });

  // Connecting an agent.
  app.get("/api/connect", (_req, res) => {
    res.json(connectInfo(mcpUrlOf(spaceOf(res))));
  });

  // The map: the built UI if it is there, otherwise a plain status page.
  let url = "";
  const uiDir = path.join(packageRoot(), "ui", "dist");
  if (fs.existsSync(path.join(uiDir, "index.html"))) {
    app.use(express.static(uiDir));
  } else {
    app.get("/", (_req, res) => {
      res.type("html").send(placeholderPage(mcpUrlOf(main), main.root));
    });
  }

  const http = await new Promise<HttpServer>((resolve, reject) => {
    // express hands a failed listen (the port is taken) to this same callback.
    const listening = app.listen(port, HOST, (err?: Error) => (err ? reject(err) : resolve(listening)));
    listening.once("error", reject);
  });
  // Live events for the map. Only pages served from this computer may listen.
  const live = new WebSocketServer({
    server: http,
    path: "/ws",
    verifyClient: ({ origin, req }: { origin?: string; req: { headers: { host?: string } } }) =>
      (!origin || LOCAL_ORIGIN.test(origin)) && LOCAL_HOST.test(req.headers.host ?? ""),
  });
  const broadcast = (event: FireflyEvent, space: Space) => {
    // Each page shows one firefly and picks out its own events by name.
    const message = JSON.stringify({ firefly: space.name, event });
    for (const client of live.clients) {
      if (client.readyState === client.OPEN) client.send(message);
    }
  };
  listeners.add(broadcast);
  // Every open map hears when the list of fireflies changes.
  changeListeners.add((change, name, _by, to) => {
    const message = JSON.stringify({ fireflies: { change, name, to } });
    for (const client of live.clients) {
      if (client.readyState === client.OPEN) client.send(message);
    }
  });

  const address = http.address();
  url = `http://localhost:${typeof address === "object" && address ? address.port : port}`;

  return {
    url,
    mcpUrl: mcpUrlOf(main),
    home: opts.home,
    sessions,
    stats,
    fireflies: () => [...spaces.values()].map((space) => ({ name: space.name, mcpUrl: mcpUrlOf(space) })),
    onFireflies: (listener) => {
      changeListeners.add(listener);
    },
    onEvent: (listener) => {
      listeners.add((event, space) =>
        listener(event, space.name, event.session ? (space.sessions.state(event.session)?.client ?? null) : null),
      );
    },
    close: async () => {
      shuttingDown = true;
      listeners.clear();
      changeListeners.clear();
      await stats.stop();
      for (const timer of goodbyes.values()) clearTimeout(timer);
      goodbyes.clear();
      await Promise.all([...spaces.values()].map((space) => space.watcher.stop()));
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
<html lang="en"><head><meta charset="utf-8"><title>firefly</title>
<style>
  body{background:#0B0B0F;color:#d8d8de;font:15px/1.6 system-ui,sans-serif;max-width:40rem;margin:12vh auto;padding:0 1.5rem}
  h1{color:#FFB347;font-weight:600;margin:0}
  p.tag{margin:.2rem 0 2rem;color:#8a8a96;font-style:italic}
  code{background:#17171d;padding:.15rem .4rem;border-radius:4px;color:#FFB347}
  pre{background:#17171d;padding:.8rem 1rem;border-radius:6px;overflow-x:auto}
</style></head><body>
<h1>firefly</h1><p class="tag">lighting the path onwards</p>
<p>firefly is running. The map is not built yet; agents can already connect.</p>
<p>MCP endpoint: <code>${esc(mcpUrl)}</code></p>
<p>Connect an agent: add an MCP server of type HTTP at that address.</p>
<p>Memory folder: <code>${esc(root)}</code></p>
</body></html>`;
}
