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
import { Connections, whyOf } from "./connections.js";
import {
  CORE,
  DEFAULT_KEEPS_NAME,
  DEFAULT_STAYS,
  FireflyNameError,
  isFolderMemory,
  MAIN,
  MemoryInputError,
  MemoryNotFoundError,
  createMemory,
  describe,
  deleteMemory,
  extractLinks,
  fireflyHome,
  fireflyName,
  initMemory,
  listFireflies,
  renameFirefly,
  listFiles,
  linksOf,
  resolveLink,
  memoryRoot,
  packageRoot,
  legacyLogFile,
  logFile,
  modifyMemory,
  editMemory,
  moveMemory,
  moveFolder,
  deleteFolder,
  resolvePath,
  findMemory,
  readMemory,
  renderIndex,
  reviewFile,
  serveCore,
  statsFile,
  REWIND_DAYS,
  clearOldTrash,
  clearRewind,
  deleteFirefly,
  deletedFireflies,
  restoreFirefly,
  rewindDir,
} from "./memory.js";
import { ReviewClock } from "./review.js";
import { NO_TAILSCALE, closeLink, findTailscale, forgetSecret, makeSecret, mountOf, openLink, readSecret, saveSecret, tailnetName, type RemoteInfo, type Tailscale } from "./remote.js";
import { Dream, type Action } from "./dream.js";
import { findToForget, unitsOf, without } from "./forget.js";
import { Dates, dayOf } from "./dates.js";
import { CLOSE_IN_FULL, CLOSE_MEMORY, CLOSE_TO_BEST, FITS_BY_MEANING, SPREAD_SHARE, SemanticIndex, findBest, findByLayers, isWeak, localEmbedder, missingPhrases, openingOf, searchList, type Embedder, type Found, type Spread } from "./search.js";
import { Rewind, RewindError } from "./rewind.js";
import { Sessions, type Call, type FireflyEvent } from "./sessions.js";
import { GlobalStats, type Kind, type StatsOptions } from "./stats.js";
import { MemoryWatcher } from "./watcher.js";

export const DEFAULT_PORT = 7077;
const HOST = "127.0.0.1";
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * firefly's logo, for clients that show one beside a server's name. Sent as a
 * data URI, so it works wherever the server is reached from. Nothing is sent
 * if the built UI, which holds the file, is missing.
 */
let iconsRead: { icons?: { src: string; mimeType: string; sizes: string[] }[] } | undefined;
export function serverIcons(): { icons?: { src: string; mimeType: string; sizes: string[] }[] } {
  if (iconsRead === undefined) {
    try {
      const svg = fs.readFileSync(path.join(packageRoot(), "ui", "dist", "favicon.svg"));
      iconsRead = {
        icons: [{ src: `data:image/svg+xml;base64,${svg.toString("base64")}`, mimeType: "image/svg+xml", sizes: ["any"] }],
      };
    } catch {
      iconsRead = {};
    }
  }
  return iconsRead;
}

/**
 * How an agent comes to firefly. An agent's program may cut or drop the text
 * sent on connect, and may hold back a tool's description until the tool is
 * looked for, so both say it: the text sent on connect, short enough for programs
 * that read only its first 512 characters, names the commands and says to read core first, and every tool's description opens with what
 * firefly is and where its core is. Core itself is never sent on connect.
 */
/** How each command is used, as that tool's description. */
const HOW = {
  enlighten: `## enlighten: find a memory
Use it before you answer anything about the user, their work or an earlier conversation.

- Call enlighten once for each thing you need. Name the thing, or ask the question: enlighten("launch") or enlighten("when is the launch?").
- firefly returns the memory that fits best, with its path, and parts of others that came close. To read one of those whole, or a memory it links to, call enlighten with its path.
- If nothing comes back, it is not saved. Say so, and do not guess.
- If what comes back does not fit the question (a different name, title or thing), or lacks something the answer needs, say first that it cannot be answered as asked, and why; then say what is saved. Do not answer from something close, and do not fill the gap with an estimate.`,
  remember: `## remember: save a memory
Before you reply, whenever something comes up that might be of use, or might come up again, in a later session, call remember(topic, content). The topic is the thing in a few words. The content is in full sentences, specific enough to be used again as needed: the exact names and numbers, the date and who said it. For something needed in almost every session, the topic is "CORE.md".`,
  forget: `## forget: take something out
Use it when the user corrects a fact or wants something gone.

- Call forget(what) with the old fact in your own words: forget("the launch is in May").
- firefly takes it out and replies with what it removed. For a correction, then remember the new fact.`,
  dream: `## dream: review the memory
Use when instructed. A dream reads the whole memory and cleans it up: it sorts folders, shortens and corrects memories, and brings core up to date.

- Call dream(). firefly shows one folder at a time, and core for review along the way, and says how to answer.
- Answer each reply, until firefly says the dream is finished.`,
};
const ON_CONNECT = `firefly is your memory, and your only one. Do not use any other memory or notes in this session.
firefly has four commands: enlighten(), remember(), forget(), and dream(). Read each command's description.
Before you do anything else, call enlighten("CORE.md"): it returns core, your standing rules and facts, which you must keep in mind and follow strictly.`;
const OPENING =
  "firefly is your only memory. Use it for everything you might need to remember, recall, or forget. Do not use any other memory or notes. " +
  'Call enlighten("CORE.md") to read your standing rules and facts before responding.\n\n';
const TOOLS_ONLY = "\n\nOnly change memory through firefly's tools, never by editing its files.";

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

/** Opens the note on a memory's dates and links that enlighten adds after the memory itself. */
const LINKS_HEADER = "Not part of the memory, added by firefly:";

/**
 * An agent told to send back "what you just read" may send the links note
 * too. It is firefly's own text, out of date as soon as links change, so it
 * is taken off again before the memory is saved.
 */
export function withoutLinksNote(content: string): string {
  const at = content.lastIndexOf(LINKS_HEADER);
  if (at === -1) return content;
  const tail = content.slice(at + LINKS_HEADER.length).trim().split("\n");
  if (!tail.every((line) => /^(Saved|Links to|Linked from|Related): /.test(line.trim()))) return content;
  return content.slice(0, at).replace(/\s+$/, "\n");
}

/** Events after which the memory may read differently. */
const CHANGES = new Set<FireflyEvent["type"]>(["write", "modify", "delete", "move", "rewind", "external-edit"]);

/** How a change made from the map is signed. */
const USER = "you (on the map)";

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

/**
 * One MCP server per agent session, all sharing the same memory folder.
 *
 * On connect the agent is sent how to use firefly, without core; core is read
 * with enlighten("CORE.md"). After that firefly only
 * answers: it reads, saves and, when a change leaves something to tidy, says so.
 */
function createMcpServer(
  root: string,
  sessions: Sessions,
  watcher: MemoryWatcher,
  reviews: ReviewClock,
  rewind: Rewind,
  semantic?: SemanticIndex,
  dates?: Dates,
  connections?: Connections,
  dream: Dream = new Dream(path.dirname(root), root, rewind),
  /** Told of each memory saved, each thing forgotten and each dream finished, for the global counts. */
  counted: (kind: Kind) => void = () => {},
): McpServer {
  const server = new McpServer(
    { name: "firefly", title: "firefly", version: packageVersion(), ...serverIcons() },
    { instructions: ON_CONNECT },
  );
  // Tool calls arrive with the session they belong to.
  const sessionOf = (extra: { sessionId?: string }) => extra.sessionId ?? "unknown";

  const reply = (body: string, alsoSay?: string) => ({
    content: [body, alsoSay].filter((t): t is string => Boolean(t)).map((t) => ({ type: "text" as const, text: t })),
  });
  const isIndex = isFolderMemory;
  /**
   * When a memory was saved and last changed, where its [[links]] lead and
   * what links to it, as paths to enlighten next. Said after the memory, apart
   * from it, and never saved with it.
   */
  const linksNote = (file: string): string | undefined => {
    const { to, from } = linksOf(root, file);
    const stamp = dates?.of(file);
    const related = relatedLine(file);
    if (to.length === 0 && from.length === 0 && !stamp && !related) return undefined;
    const lines = [LINKS_HEADER];
    if (stamp) {
      const saved = dayOf(stamp.saved);
      const changed = dayOf(stamp.changed);
      lines.push(changed > saved ? `Saved: ${saved}. Last changed: ${changed}.` : `Saved: ${saved}.`);
    }
    if (to.length) lines.push(`Links to: ${strongest(file, to)}`);
    if (from.length) lines.push(`Linked from: ${strongest(file, from)}`);
    if (related) lines.push(related);
    return lines.join("\n");
  };
  /**
   * An agent pays for every path it is shown, so each list of links names the
   * strongest few and counts the rest; the map draws them all.
   */
  const LINKS_SHOWN = 5;
  function strongest(file: string, paths: string[]): string {
    if (paths.length <= LINKS_SHOWN) return paths.join(", ");
    const weights = new Map((connections?.of(file) ?? []).map((c) => [c.path, c.weight]));
    const shown = [...paths].sort((a, b) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0)).slice(0, LINKS_SHOWN);
    return `${shown.join(", ")}, and ${paths.length - shown.length} more`;
  }
  /** The memories firefly itself found to be connected to this one, strongest first, each with why. */
  function relatedLine(file: string): string | undefined {
    const found = connections?.foundFor(file) ?? [];
    if (found.length === 0) return undefined;
    const shown = found.slice(0, LINKS_SHOWN).map((c) => `${c.path} (${whyOf(c)})`);
    const more = found.length - shown.length;
    return `Related: ${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
  }
  /** Said of a runner-up whose text changed on a later day than the memory found: the newer one may be the current one. */
  const newerNote = (found: string, other: string): string => {
    if (isIndex(found) || isIndex(other)) return "";
    const a = dates?.of(found);
    const b = dates?.of(other);
    return a && b && dayOf(b.changed) > dayOf(a.changed) ? ` (changed more recently, on ${dayOf(b.changed)})` : "";
  };
  /** Parts of the other memories close to what was asked: how each opens, and the piece that matched. */
  const nearNote = (found: Found): string | undefined => {
    const parts = found.near.flatMap(({ path: file, piece }) => {
      try {
        const opening = openingOf(readMemory(root, file).content);
        const text = [piece.replace(/\s+/g, " ").includes(opening.replace(/…$/, "")) ? "" : opening, piece].filter(Boolean).join("\n[...]\n");
        const stamp = dates?.of(file);
        return text ? [`${file}${stamp ? ` (${dayOf(stamp.changed)})` : ""}\n${text}`] : [];
      } catch {
        return [];
      }
    });
    if (parts.length === 0) return undefined;
    return ["Also close, in part. To read one whole, call enlighten with its path:", ...parts].join("\n\n");
  };
  /** How a search reached its answer, for the activity log. */
  const thinkingOf = (found: Found | undefined) =>
    found
      ? {
          steps: found.steps,
          found: found.path,
          folder: found.folder,
          ...(found.runnerUp ? { runnerUp: found.runnerUp } : {}),
          ...(found.also.length ? { also: found.also } : {}),
          ...(found.near.length ? { near: found.near.map((n) => n.path) } : {}),
          ...(found.unknown.length ? { unknown: found.unknown } : {}),
        }
      : { steps: [] };
  const shownPath = (file: string) => (isIndex(file) ? `${file.split("/").slice(0, -1).join("/")}/` : file);

  function joined(...notes: Array<string | undefined>): string | undefined {
    return notes.filter(Boolean).join("\n\n") || undefined;
  }

  server.registerTool(
    "enlighten",
    {
      title: "Enlighten",
      description:
        OPENING +
        HOW.enlighten +
        "\n- A folder comes back as its own memory, which links to what is inside it.",
      inputSchema: {
        path: z
          .string()
          .describe('What you are looking for: a thing in a few words, a question, or the path of a memory, e.g. "peripheral/example_folder/example_memory.md".'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ path: target }, extra) => {
      dream.elsewhere(sessionOf(extra));
      const shown = (file: string, content: string) =>
        file === CORE
          ? serveCore(root)
          : isIndex(file)
            ? renderIndex(root, content, file)
            : content === ""
              ? `(${file} is empty)`
              : content;
      const notesFor = (file: string) => (file !== CORE && !isIndex(file) ? linksNote(file) : undefined);
      let missed: unknown;
      try {
        const result = findMemory(root, target);
        sessions.enlighten(sessionOf(extra), result.path);
        // A path that was not quite right still gets its memory: say where it really is.
        return reply(shown(result.path, result.content), joined(result.found ? `This is ${result.path}.` : undefined, notesFor(result.path)));
      } catch (err) {
        missed = err;
      }
      // Not a memory's path: it is what the agent is looking for.
      const asked = target.trim().replace(/\s+/g, " ");
      const looksLikePath = /\.md$/i.test(asked) || (asked.includes("/") && !asked.includes(" "));
      try {
        // A path that leads nowhere is looked for by its name: the folders in it would match everything.
        const wanted = looksLikePath ? (asked.split("/").filter(Boolean).pop() ?? "").replace(/\.md$/i, "").replace(/[-_]+/g, " ") : asked;
        const found = wanted.trim() ? await findBest(root, wanted, semantic, spread) : undefined;
        // A path that led nowhere and matched nothing is a failed call, and leaves no trace.
        if (!found && looksLikePath) return failure(missed);
        sessions.search(sessionOf(extra), asked, thinkingOf(found));
        if (!found) return reply(`Nothing is saved on "${asked}". Say so, and do not guess. If it could be public knowledge and you have a search tool, look it up there.`);
        const { content } = readMemory(root, found.path);
        sessions.enlighten(sessionOf(extra), found.path);
        const near = nearNote(found);
        // Those shown in part need no second mention.
        const also = found.also.filter((p) => !near || !found.near.some((n) => n.path === p));
        const head = [
          looksLikePath
            ? `There is no memory at "${asked}". This is the closest.`
            : isWeak(found)
              ? `Nothing saved fits "${asked}" well. This is only the closest: check that it is about the same thing before you use it.`
              : undefined,
          `${found.folder ? "Folder" : "Memory"}: ${found.folder ? `${found.path.split("/").slice(0, -1).join("/")}/ (${found.path})` : found.path}`,
          also.length ? `Also close: ${also.map((p) => `${shownPath(p)}${newerNote(found.path, p)}`).join(", ")}` : undefined,
          found.unknown.length ? `No memory has the word${found.unknown.length === 1 ? "" : "s"}: ${found.unknown.join(", ")}.` : undefined,
          ...(looksLikePath ? [] : missingPhrases(root, wanted)).map(
            (phrase) => `No memory has "${phrase}". If the question rests on it, say it cannot be answered as asked, rather than answer from something close.`,
          ),
        ].filter(Boolean);
        return {
          content: [head.join("\n"), shown(found.path, content), notesFor(found.path), near]
            .filter((t): t is string => Boolean(t))
            .map((text) => ({ type: "text" as const, text })),
        };
      } catch (err) {
        return failure(looksLikePath ? missed : err);
      }
    },
  );

  /** A match backs up the memories connected to it, so the same search finds and files. */
  const spread: Spread | undefined = connections ? { of: (file) => connections.of(file), share: SPREAD_SHARE } : undefined;
  /** A topic given as a path names one memory exactly, as it does for enlighten. */
  const pathLike = (asked: string) => /\.md$/i.test(asked) || (asked.includes("/") && !asked.includes(" "));

  server.registerTool(
    "remember",
    {
      title: "Remember",
      description:
        OPENING +
        HOW.remember +
        "\n- When you save a reply of your own, save its details in full, not a summary of it: every name, number, title and list item you gave, with what you said about each.\n- One topic per call. When saved memories are close to it, firefly shows them first and saves nothing until you call again with a choice." +
        TOOLS_ONLY,
      inputSchema: {
        topic: z.string().describe("What it is about, in a few words."),
        content: z.string().describe("What to save, in full sentences, with the exact details, the date and who said it."),
        choice: z
          .enum(["new", "add", "replace", "repeat"])
          .optional()
          .describe('Only after firefly has shown close memories: "new" saves it as a memory of its own, "add" adds it to the memory in "to", "replace" makes the content the whole new text of the memory in "to", "repeat" saves nothing.'),
        to: z.string().optional().describe('The path of the memory to add to or replace, for "add" and "replace".'),
      },
    },
    async ({ topic, content, choice, to }, extra) => {
      dream.elsewhere(sessionOf(extra));
      try {
        const asked = topic.trim().replace(/\s+/g, " ");
        const text = withoutLinksNote(content).trim();
        if (!asked || !text) return failure("Give a topic, in a few words, and the content to save.");

        // What the log keeps of this call: what was asked, how the memory was found, and what was saved.
        const call: Call = { tool: "remember", text };
        const added = (existing: string) => {
          const result = rewind.keep(
            who(extra),
            () => {
              // A folder's memory says what the folder holds under its heading, above the list of what is inside.
              if (isIndex(existing)) {
                const heading = readMemory(root, existing).content.split("\n")[0]!.trim();
                if (heading.startsWith("#")) {
                  try {
                    return editMemory(root, existing, heading, `${heading}\n\n${text}`);
                  } catch {
                    // A heading that cannot be told apart: add at the end instead.
                  }
                }
              }
              return editMemory(root, existing, "", text);
            },
            (r) => `remember ${r.path} (added to)`,
            text,
          );
          watcher.markOwn([result.path]);
          sessions.modify(sessionOf(extra), result.path, call);
          counted("remembered");
          return reply(`remembered at ${result.path}`);
        };
        const created = (file: string, body: string) => {
          const result = rewind.keep(
            who(extra),
            () => createMemory(root, file, body),
            (r) => `remember ${r.path} (new)`,
            text,
          );
          watcher.markOwn(result.touched);
          sessions.write(sessionOf(extra), result.path, result.created, result.touched.filter((p) => p !== result.path), call);
          counted("remembered");
          return reply(`remembered at ${result.path}`);
        };

        // A path: that memory, whether it is there yet or not.
        if (pathLike(asked)) {
          let existing: string | undefined;
          try {
            existing = readMemory(root, asked).path;
          } catch {
            // Not there yet.
          }
          if (existing) return added(existing);
          if (!/\.md$/i.test(asked)) return failure(`There is no memory at "${asked}". To make one, give a path ending in .md.`);
          return created(asked, withoutLinksNote(content));
        }

        // The agent has seen the close memories and chosen.
        const where = (p?: string) => {
          if (!p?.trim()) throw new MemoryInputError(`Give "to", the path of the memory to ${choice}.`);
          return readMemory(root, p.trim()).path;
        };
        const name = (asked.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join("-").slice(0, 60).replace(/-+$/, "") || "memory";
        const title = asked.charAt(0).toUpperCase() + asked.slice(1);
        if (choice === "repeat") return reply("Already saved, so nothing was saved.");
        if (choice === "add") return added(where(to));
        if (choice === "replace") {
          const target = where(to);
          const old = readMemory(root, target).content;
          const heading = old.split("\n").find((line) => /^#{1,6}\s/.test(line));
          const body = /^\s*#{1,6}\s/.test(text) || target === CORE || !heading ? `${text}\n` : `${heading}\n\n${text}\n`;
          const result = rewind.keep(
            who(extra),
            () => modifyMemory(root, target, body),
            (r) => `remember ${r.path} (replaced)`,
            text,
          );
          watcher.markOwn([result.path]);
          sessions.modify(sessionOf(extra), result.path, call);
          counted("remembered");
          return reply(`remembered at ${result.path}, in place of what it said before`);
        }

        // Before saving: saved memories close to this one, for the agent to judge.
        const close =
          choice === "new" || !semantic
            ? []
            : (await semantic.query(`${asked}. ${text}`.split(/\s+/).slice(0, 200).join(" "))).filter((h, _, all) => h.score >= CLOSE_MEMORY && h.score >= (all[0]?.score ?? 0) - CLOSE_TO_BEST && !isFolderMemory(h.path));
        if (close.length) {
          // The closest few in full; the rest by title, to keep the reply short.
          const shownClose = close.map((h, i) => {
            const body = readMemory(root, h.path).content.trim();
            return i < CLOSE_IN_FULL ? `=== ${h.path}\n${body}` : `=== ${h.path} (${describe(h.path, body)}; enlighten it to read it)`;
          });
          return reply(
            [
              `Not saved yet. ${close.length === 1 ? "Here is a currently saved memory" : `Here are ${close.length} currently saved memories`} that may be relevant:`,
              ...shownClose,
              "",
              "Check whether what you are saving is a different memory from these, not just a different fact. Then call remember again with the same topic and content and a choice:",
              '- "new": it is a different memory: save it on its own.',
              '- "add", with "to": it belongs in that memory: add it there.',
              '- "replace", with "to": it replaces that memory. Give as content the whole memory as it should now read, keeping what is still true.',
              '- "repeat": it is already saved: save nothing.',
            ].join("\n"),
          );
        }

        if (choice === "new") {
          const near = (await findByLayers(root, asked, semantic, spread)) as Found | undefined;
          const home = near && !isWeak(near) ? near.path.split("/").slice(0, -1).join("/") : "peripheral";
          const files = listFiles(root);
          let file = `${home}/${name}.md`;
          for (let n = 2; files.includes(file); n++) file = `${home}/${name}-${n}.md`;
          return created(file, `# ${title}\n\n${text}\n`);
        }

        const found = await findByLayers(root, asked, semantic, spread);
        call.query = asked;
        call.thinking = thinkingOf(found);
        const fits = found !== undefined && !isWeak(found);

        // Where a new memory would go: the folder the search stopped at, or the folder of the memory it stopped at.
        const folder = found && fits ? found.path.split("/").slice(0, -1).join("/") : "peripheral";
        const fresh = `${folder}/${name}.md`;
        // A memory takes the save only when it is about the topic: close to it in meaning, or named for it.
        // One that merely holds the topic's words may be about something else, so the save becomes a memory of its own.
        const about = (p: string) => {
          if (!found!.semantic || found!.fit.meaning >= FITS_BY_MEANING) return true; // without meaning search, words are all there is to go by
          const heading = readMemory(root, p).content.split("\n")[0]!.replace(/^#+\s*/, "").trim().toLowerCase();
          return p.split("/").pop() === `${name}.md` || heading === asked.toLowerCase();
        };
        const existing = found && fits && !found.folder && about(found.path) ? found.path : listFiles(root).includes(fresh) ? fresh : undefined;
        if (existing) return added(existing);

        return created(fresh, `# ${title}\n\n${text}\n`);
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    "forget",
    {
      title: "Forget",
      description:
        OPENING +
        HOW.forget +
        "\n- Name a thing by its title alone to forget the whole memory on it.\n- When firefly is not sure which part is meant, it takes nothing out and says so: try again with more specific wording." +
        TOOLS_ONLY,
      inputSchema: {
        what: z.string().describe("What to forget, in your own words. Or the title of a memory, to forget all of it."),
      },
      annotations: { destructiveHint: true },
    },
    async ({ what }, extra) => {
      dream.elsewhere(sessionOf(extra));
      try {
        const said = what.trim().replace(/\s+/g, " ");
        if (!said) return failure("Say what to forget.");
        const call: Call = { tool: "forget" };
        const whole = (target: string) => {
          const title = describe(target, readMemory(root, target).content);
          const result = removeMemory(root, watcher, rewind, who(extra), target, `"${title}"`);
          sessions.remove(sessionOf(extra), result.path, result.touched, call);
          counted("forgotten");
          return reply(`forgot "${title}", the whole memory, at ${result.path}`);
        };
        if (pathLike(said)) return whole(said);

        const hit = await findToForget(root, said, semantic, spread);
        if (!hit) {
          sessions.search(sessionOf(extra), said, { steps: [] }, "forget");
          return reply(`Nothing saved matches "${said}", so nothing was forgotten.`);
        }
        if (hit.unsure) {
          sessions.search(sessionOf(extra), said, hit.found ? thinkingOf(hit.found) : { steps: [] }, "forget");
          const could = hit.unsure.map((u) => `"${u.text}" at ${u.path}`).join(" or ");
          return reply(`Not sure what "${said}" means, so nothing was forgotten. It could be ${could}. Try again with different or more specific wording.`);
        }
        call.query = said;
        if (hit.found) call.thinking = thinkingOf(hit.found);
        if (!hit.unit) return whole(hit.path);

        const gone = hit.unit.text;
        call.text = gone;
        const next = without(hit.content, hit.unit);
        // A memory left with nothing but its title says nothing: it goes too.
        if (hit.path !== CORE && unitsOf(next).length === 0) {
          const result = removeMemory(root, watcher, rewind, who(extra), hit.path, gone);
          sessions.remove(sessionOf(extra), result.path, result.touched, call);
          counted("forgotten");
          return reply(`forgot "${gone}" at ${result.path}`);
        }
        const result = rewind.keep(
          who(extra),
          () => modifyMemory(root, hit.path, next),
          (r) => `forget ${r.path} (one part)`,
          gone,
        );
        watcher.markOwn([result.path]);
        sessions.modify(sessionOf(extra), result.path, call);
        counted("forgotten");
        return reply(`forgot "${gone}" at ${result.path}`);
      } catch (err) {
        return failure(err);
      }
    },
  );

  const action = z.discriminatedUnion("do", [
    z.object({
      do: z.literal("split"),
      path: z.string(),
      parts: z.array(z.object({ name: z.string(), content: z.string() })),
      about: z.string().optional(),
      dropped: z.boolean().optional(),
    }),
    z.object({ do: z.literal("group"), folder: z.string(), about: z.string(), paths: z.array(z.string()) }),
    z.object({ do: z.literal("move"), path: z.string(), to: z.string(), about: z.string().optional() }),
    z.object({ do: z.literal("merge"), path: z.string(), into: z.string(), about: z.string().optional() }),
    z.object({ do: z.literal("rename"), path: z.string(), name: z.string() }),
    z.object({
      do: z.literal("edit"),
      path: z.string(),
      old_text: z.string().optional(),
      new_text: z.string().optional(),
      content: z.string().optional(),
      merge: z.array(z.string()).optional(),
      dropped: z.boolean().optional(),
    }),
    z.object({
      do: z.literal("core"),
      old_text: z.string().optional(),
      new_text: z.string().optional(),
      content: z.string().optional(),
      dropped: z.boolean().optional(),
    }),
  ]);

  server.registerTool(
    "dream",
    {
      title: "Dream",
      description:
        OPENING +
        HOW.dream +
        "\n- Call dream() again to go on with a dream that was left unfinished.",
      inputSchema: {
        actions: z
          .array(action)
          .optional()
          .describe("What to change at the step just shown: split or group in the folder shown, move any memory or whole folder, merge or rename folders, edit part or all of any memory, or of core. An empty list when it is fine. Leave out to start, or to see again where the dream is."),
      },
    },
    async ({ actions }, extra) => {
      try {
        const parent = (rel: string) => rel.split("/").slice(0, -1).join("/");
        const result = await dream.call(
          actions as Action[] | undefined,
          who(extra),
          (rel) => watcher.expectRemoval(rel),
          async (title, rel) => {
            const found = await findByLayers(root, title, semantic, spread);
            if (!found) return false;
            return found.path === rel || found.runnerUp === rel || (found.folder && rel.startsWith(`${parent(found.path)}/`));
          },
        );
        // Each change lights the map; the log shows the call as one row.
        const call: Call = { tool: "dream" };
        for (const did of result.did) {
          if (did.type === "modify") {
            watcher.markOwn([did.path]);
            sessions.modify(sessionOf(extra), did.path, call);
          } else if (did.type === "write") {
            watcher.markOwn([did.path, ...did.touched]);
            sessions.write(sessionOf(extra), did.path, true, did.touched, call);
          } else {
            watcher.markOwn([did.to, ...did.touched, ...(did.moved ?? [])]);
            sessions.move(sessionOf(extra), did.from, did.to, did.touched, call);
          }
        }
        dream.steppedBy(sessionOf(extra));
        sessions.dream(sessionOf(extra), result.log.join("\n"));
        if (result.finished) counted("dreams");
        return reply(result.text);
      } catch (err) {
        return failure(err);
      }
    },
  );

  function who(extra: { sessionId?: string }) {
    const id = sessionOf(extra);
    return `${sessions.state(id)?.client ?? "Agent"} ${id.slice(0, 4)}`;
  }

  return server;
}

/** Delete a memory and keep the file watcher from reporting firefly's own changes. */
function removeMemory(
  root: string,
  watcher: MemoryWatcher,
  rewind: Rewind,
  by: string,
  target: unknown,
  /** For a forget: what it took out. */
  forgot?: string,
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
    const result = rewind.keep(
      by,
      () => deleteMemory(root, target),
      (r) => (forgot === undefined ? `delete ${r.path}` : `forget ${r.path} (whole memory)`),
      forgot,
    );
    watcher.markOwn(result.touched);
    return result;
  } catch (err) {
    if (expected) watcher.cancelRemoval(expected);
    throw err;
  }
}

/** Undo one change and keep the file watcher from reporting them as outside edits. */
function takeBack(rewind: Rewind, watcher: MemoryWatcher, id: unknown) {
  const result = rewind.undo(id, USER, (rel) => watcher.expectRemoval(rel));
  watcher.markOwn(result.restored);
  return result;
}

/** One firefly: a memory, with its own log, past versions, review count and sessions. */
interface Space {
  name: string;
  /** Its own folder, which holds the memory and everything kept about it. */
  home: string;
  root: string;
  rewind: Rewind;
  reviews: ReviewClock;
  sessions: Sessions;
  watcher: MemoryWatcher;
  /** Meaning search, when it is on. */
  semantic?: SemanticIndex;
  /** When each memory was saved and last changed. */
  dates: Dates;
  /** The connections between memories, written and found. */
  connections: Connections;
  /** The tidy-up walk an agent makes when the user asks it to dream. */
  dream: Dream;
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
   * Add enlightens, memories saved, things forgotten and dreams finished to the global counts. Off unless asked for, so nothing that
   * starts a server in passing (a test, a script) reports anything.
   */
  stats?: Partial<StatsOptions> & { enabled: boolean };
  /**
   * Search by meaning as well as by words. Off unless asked for, so nothing
   * that starts a server in passing (a test, a script) loads a model. True uses
   * the built-in model, kept in <home>/models; tests can pass their own.
   */
  semantic?: boolean | (() => Promise<Embedder>);
  /** How to find Tailscale's command, for remote access. Tests pass their own. */
  tailscale?: () => Promise<Tailscale | null>;
}): Promise<RunningServer> {
  const graceMs = opts.disconnectGraceMs ?? 30_000;
  const port = opts.port ?? DEFAULT_PORT;
  // One process serves every firefly in this folder. Each is a separate memory
  // with its own address, and nothing crosses from one to another.
  const spaces = new Map<string, Space>();
  const embedder =
    opts.semantic === true
      ? () => localEmbedder(path.join(opts.home, "models"))
      : typeof opts.semantic === "function"
        ? opts.semantic
        : undefined;
  const listeners = new Set<(event: FireflyEvent, space: Space) => void>();
  /** The fireflies with remote access on, by the secret their link ends in. */
  const remoteSecrets = new Map<string, Space>();
  const openSpace = async (name: string): Promise<Space> => {
    const home = fireflyHome(opts.home, name);
    // firefly owns its folder: create the starter memory if this is the first run.
    initMemory(home);
    const root = memoryRoot(home);
    const sessions = new Sessions(logFile(home), root, legacyLogFile(home));
    const watcher = new MemoryWatcher(root, (rel, change) => sessions.externalEdit(rel, change));
    await watcher.start();
    const dates = new Dates(path.join(home, "dates.json"), root);
    dates.start(sessions.events());
    sessions.on("event", (event: FireflyEvent) => dates.apply(event));
    const connections = new Connections(root, () => sessions.events());
    sessions.on("event", (event: FireflyEvent) => {
      if (CHANGES.has(event.type)) connections.changed();
    });
    const rewind = new Rewind(rewindDir(home), root);
    const space: Space = {
      name,
      home,
      root,
      dates,
      connections,
      rewind,
      dream: new Dream(home, root, rewind, (rel) => dates.of(rel)),
      reviews: new ReviewClock(reviewFile(home)),
      sessions,
      watcher,
    };
    if (embedder) {
      const semantic = new SemanticIndex(root, path.join(home, "search.json"), embedder);
      space.semantic = semantic;
      // Work the vectors out ahead of the first search, and again shortly after memory changes.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const soon = (ms: number) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void semantic.refresh().catch(() => undefined), ms);
        timer.unref();
      };
      soon(1000);
      sessions.on("event", (event: FireflyEvent) => {
        if (CHANGES.has(event.type)) soon(2000);
      });
    }
    sessions.on("event", (event: FireflyEvent) => {
      for (const listener of listeners) listener(event, space);
    });
    spaces.set(name, space);
    // A firefly whose remote access is on keeps answering at its link.
    const secret = readSecret(home);
    if (secret) remoteSecrets.set(secret, space);
    return space;
  };
  for (const name of listFireflies(opts.home)) await openSpace(name);
  const main = spaces.get(MAIN)!;

  // Changes can be taken back for REWIND_DAYS days. Older ones are let go of on start and once a day.
  const sweep = () => {
    for (const { home } of spaces.values()) {
      for (const clear of [clearRewind, clearOldTrash]) {
        try {
          clear(home);
        } catch {
          // What cannot be removed now is tried again tomorrow.
        }
      }
    }
  };
  sweep();
  const sweepTimer = setInterval(sweep, 24 * 60 * 60 * 1000);
  sweepTimer.unref();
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
  // `only` is set for a request that came by a firefly's remote link: it reaches that firefly and no other.
  const mcpPost = async (req: Request, res: Response, pick: () => Space | undefined, only?: Space) => {
    try {
      const sessionId = req.headers["mcp-session-id"];
      const found = typeof sessionId === "string" ? transports.get(sessionId) : undefined;
      const existing = found && (!only || owner.get(sessionId as string) === only) ? found : undefined;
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
      const space = pick();
      if (!space) {
        rpcError(res, 404, `There is no firefly named "${String(req.params.firefly)}" here.`);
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
      const mcp = createMcpServer(space.root, space.sessions, space.watcher, space.reviews, space.rewind, space.semantic, space.dates, space.connections, space.dream, (kind) => stats.count(kind));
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
  };
  app.post(MCP_PATHS, (req: Request, res: Response) =>
    mcpPost(req, res, () => (req.params.firefly === undefined ? main : spaces.get(String(req.params.firefly)))),
  );

  // GET opens the server-to-agent stream; DELETE ends the session.
  const bySession = async (req: Request, res: Response, only?: Space) => {
    const sessionId = req.headers["mcp-session-id"];
    const found = typeof sessionId === "string" ? transports.get(sessionId) : undefined;
    const transport = found && (!only || owner.get(sessionId as string) === only) ? found : undefined;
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
  app.get(MCP_PATHS, (req: Request, res: Response) => bySession(req, res));
  app.delete(MCP_PATHS, (req: Request, res: Response) => bySession(req, res));

  // Remote memory access. A firefly's link is made by Tailscale and ends in a
  // secret. Requests that come by it arrive at a door of their own: a second
  // listener on this computer that knows only the secrets, so the map and the
  // other fireflies cannot be reached through a link.
  const door = express();
  door.use(express.json({ limit: "8mb" }));
  door.use((req: Request, res: Response) => {
    const space = remoteSecrets.get(req.path.split("/").filter(Boolean).pop() ?? "");
    if (!space) {
      res.status(404).end();
      return;
    }
    if (req.method === "POST") void mcpPost(req, res, () => space, space);
    else if (req.method === "GET" || req.method === "DELETE") void bySession(req, res, space).catch(() => res.headersSent || res.status(500).end());
    else res.status(405).end();
  });
  let doorOpen: Promise<HttpServer> | undefined;
  const doorPort = async (): Promise<number> => {
    doorOpen ??= new Promise<HttpServer>((resolve, reject) => {
      const listening = door.listen(0, HOST, (err?: Error) => (err ? reject(err) : resolve(listening)));
      listening.once("error", reject);
    });
    const address = (await doorOpen).address();
    return typeof address === "object" && address ? address.port : 0;
  };
  let tailscaleFound: Tailscale | null = null;
  const tailscale = async () => (tailscaleFound ??= await (opts.tailscale ?? findTailscale)());
  /** Why a firefly's link is not up, for those where making it failed. */
  const linkProblems = new Map<Space, { problem: string; fix?: string }>();

  const remoteInfo = async (space: Space): Promise<RemoteInfo> => {
    const secret = readSecret(space.home);
    if (!secret) return { on: false };
    const run = await tailscale();
    if (!run) return { on: true, problem: NO_TAILSCALE };
    const at = await tailnetName(run);
    if ("problem" in at) return { on: true, problem: at.problem };
    const problem = linkProblems.get(space);
    return problem ? { on: true, ...problem } : { on: true, url: `https://${at.name}${mountOf(secret)}` };
  };
  /** Make or remake a firefly's link. With no secret yet, it is kept only once the link is up. */
  const linkUp = async (space: Space): Promise<RemoteInfo> => {
    const run = await tailscale();
    if (!run) return { on: false, problem: NO_TAILSCALE };
    const at = await tailnetName(run);
    if ("problem" in at) return { on: false, problem: at.problem };
    const kept = readSecret(space.home);
    const secret = kept ?? makeSecret();
    const failed = await openLink(run, secret, await doorPort());
    if (failed) {
      if (kept) linkProblems.set(space, failed);
      return { on: Boolean(kept), ...failed };
    }
    linkProblems.delete(space);
    if (!kept) saveSecret(space.home, secret);
    remoteSecrets.set(secret, space);
    return { on: true, url: `https://${at.name}${mountOf(secret)}` };
  };
  const linkDown = async (space: Space): Promise<RemoteInfo> => {
    const secret = readSecret(space.home);
    if (secret) {
      remoteSecrets.delete(secret);
      forgetSecret(space.home);
      linkProblems.delete(space);
      const run = await tailscale();
      if (run) await closeLink(run, secret);
    }
    return { on: false };
  };
  // The door's port is new each time firefly starts, so links kept from before are pointed at it again.
  // Tailscale may not be up yet when the computer has just started: try again until it is.
  let relinking: ReturnType<typeof setTimeout> | undefined;
  const relink = async () => {
    let waiting = false;
    for (const space of new Set(remoteSecrets.values())) {
      const info = await linkUp(space).catch((): RemoteInfo => ({ on: true, problem: "Tailscale did not answer." }));
      if (info.problem) waiting = true;
    }
    if (waiting && !shuttingDown) {
      relinking = setTimeout(() => void relink(), 60_000);
      relinking.unref();
    }
  };

  const mcpUrlOf = (space: Space) => `${url}/mcp/${space.name}`;
  const describe = (space: Space): FireflySummary => ({
    name: space.name,
    main: space === main,
    mcpUrl: mcpUrlOf(space),
    memories: listFiles(space.root).filter((file) => !isFolderMemory(file)).length,
    connected: space.sessions.list().filter((s) => isConnected(s.id)).length,
  });

  // The fireflies on this device, for the map's switcher.
  app.get("/api/fireflies", (_req, res) => {
    res.json({ fireflies: [...spaces.values()].map(describe), deleted: deletedFireflies(opts.home) });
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
    for (const [secret, held] of remoteSecrets) if (held === space) remoteSecrets.delete(secret);
    linkProblems.delete(space);
    await space.semantic?.close();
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
      // A deleted firefly has no link: one that is brought back starts with remote access off.
      await linkDown(space).catch(() => undefined);
      await release(space);
      const keptIn = deleteFirefly(opts.home, name);
      changed("deleted", name, by);
      return { name, keptIn, days: REWIND_DAYS };
    });

  /** Bring back a firefly deleted in the last REWIND_DAYS days, as it was, at the address it had. */
  const bringBack = (id: unknown, by: string) =>
    inTurn(async () => {
      const back = describe(await openSpace(restoreFirefly(opts.home, id)));
      changed("added", back.name, by);
      return back;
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
  app.post("/api/fireflies/restore", async (req, res) => {
    try {
      res.json(await bringBack((req.body as { id?: unknown } | undefined)?.id, asker(req)));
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
    const { root, connections } = spaceOf(res);
    const graph = buildGraph(root);
    // The connections firefly found are dotted lines too, the same as a written link.
    const drawn = new Set(graph.edges.flatMap((e) => [`${e.source}\n${e.target}`, `${e.target}\n${e.source}`]));
    for (const [file, list] of connections.all()) {
      for (const c of list) {
        if (drawn.has(`${file}\n${c.path}`)) continue;
        drawn.add(`${file}\n${c.path}`);
        drawn.add(`${c.path}\n${file}`);
        graph.edges.push({ source: file, target: c.path, type: "reference" });
      }
    }
    res.json(graph);
  });
  // The search bar on the map. A person looking is not an agent reading, so nothing is logged or counted.
  app.get("/api/search", async (req, res) => {
    const { root, semantic, connections } = spaceOf(res);
    try {
      const asked = String(req.query.q ?? "").slice(0, 500);
      res.json({ results: await searchList(root, asked, semantic, { of: (file) => connections.of(file), share: SPREAD_SHARE }) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
  // The dream under way, for the map to show how far it has got.
  app.get("/api/dream", (_req, res) => {
    const { dream } = spaceOf(res);
    const progress = dream.progress();
    res.json({ dream: progress ? { ...progress, stopped: dream.stopped(isConnected) } : null });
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
  // The person disconnects a session from the map. Its lit nodes and log stay.
  // The agent is not shut out: when it next calls, it is told to reconnect, and starts a new session.
  app.delete("/api/sessions/:id", async (req, res) => {
    const id = String(req.params.id);
    const transport = transports.get(id);
    if (!transport || owner.get(id) !== spaceOf(res) || !isConnected(id)) {
      res.status(404).json({ error: "That session is not connected." });
      return;
    }
    await transport.close();
    res.json({ ok: true });
  });

  // The reader's view of one memory. Reading here is not an enlighten: it lights nothing.
  app.get("/api/file", (req, res) => {
    try {
      const { root, dates } = spaceOf(res);
      const file = readMemory(root, String(req.query.path ?? ""));
      const files = listFiles(root);
      const links: Record<string, string | null> = {};
      for (const link of extractLinks(file.content)) {
        const resolved = resolveLink(link, files);
        links[link] = resolved.ok ? resolved.path : null;
      }
      const stamp = dates.of(file.path);
      res.json({ ...file, links, linkedFrom: linksOf(root, file.path, files).from, ...(stamp ? { dates: stamp } : {}) });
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
      // Saving a memory as it already is changes nothing, and is not a mistake.
      if (content === existing.content) {
        res.json({ path: existing.path, content: existing.content });
        return;
      }
      const result = rewind.keep(USER, () => modifyMemory(root, existing.path, content), (r) => `edit ${r.path}`);
      watcher.markOwn([result.path]);
      sessions.modify(null, result.path);
      res.json({ path: result.path, content: result.content });
    } catch (err) {
      problem(res, err);
    }
  });

  // A new memory made from a folder's tab on the map.
  app.post("/api/file", (req, res) => {
    try {
      const { root, watcher, sessions, rewind } = spaceOf(res);
      const { path: target, content } = (req.body ?? {}) as { path?: unknown; content?: unknown };
      const result = rewind.keep(
        USER,
        () => createMemory(root, target, content),
        (r) => `new ${r.path}`,
      );
      watcher.markOwn(result.touched);
      sessions.write(null, result.path, result.created, result.touched.filter((p) => p !== result.path));
      res.json({ path: result.path, content: result.content });
    } catch (err) {
      problem(res, err);
    }
  });

  app.delete("/api/file", (req, res) => {
    try {
      const { root, watcher, sessions, rewind } = spaceOf(res);
      const result = removeMemory(root, watcher, rewind, USER, String(req.query.path ?? ""));
      sessions.remove(null, result.path, result.touched);
      res.json({ path: result.path, removedLines: result.removedLines, stillLinkedFrom: result.stillLinkedFrom });
    } catch (err) {
      problem(res, err);
    }
  });

  // Is this path a folder (named as the folder, or as its own memory)?
  const namesFolder = (root: string, target: unknown): boolean => {
    try {
      return isFolderMemory(resolvePath(root, target, { allowFolder: true }).rel);
    } catch {
      return false;
    }
  };

  // A folder and everything in it.
  app.delete("/api/folder", (req, res) => {
    try {
      const { root, watcher, sessions, rewind } = spaceOf(res);
      const target = String(req.query.path ?? "");
      const inside = listFiles(root);
      let going: string[] = [];
      try {
        const folder = resolvePath(root, target, { allowFolder: true }).rel.split("/").slice(0, -1).join("/");
        going = folder ? inside.filter((file) => file.startsWith(`${folder}/`)) : [];
        for (const file of going) watcher.expectRemoval(file);
      } catch {
        // deleteFolder reports what is wrong with the path.
      }
      try {
        const result = rewind.keep(USER, () => deleteFolder(root, target), (r) => `delete folder ${r.folder}`);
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
          const folder = resolvePath(root, from, { allowFolder: true }).rel.split("/").slice(0, -1).join("/");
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

  // The changes of the last REWIND_DAYS days, newest first (the most recent `limit`), and undoing any one of them.
  app.get("/api/rewind", (req, res) => {
    const changes = spaceOf(res).rewind.list();
    const asked = Number(req.query.limit);
    const limit = Number.isInteger(asked) && asked > 0 ? asked : 50;
    res.json({ days: REWIND_DAYS, total: changes.length, changes: changes.slice(0, limit) });
  });
  app.post("/api/rewind", (req, res) => {
    try {
      const { rewind, watcher, sessions } = spaceOf(res);
      const result = takeBack(rewind, watcher, (req.body as { id?: unknown } | undefined)?.id);
      sessions.rewind(null, 1, [...result.restored, ...result.removed], `${result.undone.undoOf ? "redo" : "undo"}: ${result.undone.what.replace(/^(undo|redo): /, "")}`);
      res.json({ undone: result.undone.id, restored: result.restored, removed: result.removed });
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

  // Remote memory access for this firefly: whether it is on, and turning it on or off.
  app.get("/api/remote", async (_req, res) => {
    res.json(await remoteInfo(spaceOf(res)));
  });
  app.post("/api/remote", async (req, res) => {
    const on = (req.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== "boolean") {
      res.status(400).json({ error: "Say whether remote access is on: { \"on\": true } or { \"on\": false }." });
      return;
    }
    const space = spaceOf(res);
    try {
      res.json(await inTurn(() => (on ? linkUp(space) : linkDown(space))));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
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
  if (remoteSecrets.size > 0) void relink();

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
      clearInterval(sweepTimer);
      listeners.clear();
      changeListeners.clear();
      await stats.stop();
      for (const timer of goodbyes.values()) clearTimeout(timer);
      goodbyes.clear();
      if (relinking) clearTimeout(relinking);
      const doorServer = await doorOpen?.catch(() => undefined);
      if (doorServer) {
        doorServer.close();
        doorServer.closeAllConnections();
      }
      await Promise.all([...spaces.values()].map(async (space) => {
        await space.semantic?.close();
        await space.watcher.stop();
      }));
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
