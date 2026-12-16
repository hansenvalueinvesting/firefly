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
  LONG_INDEX_WORDS,
  LONG_WORDS,
  brokenLinks,
  DEFAULT_KEEPS_NAME,
  DEFAULT_STAYS,
  FireflyNameError,
  isFolderMemory,
  MAIN,
  MemoryNotFoundError,
  createMemory,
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
  memoryOverview,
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
  wordCount,
  statsFile,
  trashDir,
  trashFirefly,
  emptyTrash,
} from "./memory.js";
import { ReviewClock } from "./review.js";
import { Dates, dayOf } from "./dates.js";
import { SPREAD_SHARE, SemanticIndex, findByLayers, isWeak, localEmbedder, type Embedder, type Found, type Spread } from "./search.js";
import { KEPT, Rewind, RewindError, rewindDir, type Change } from "./rewind.js";
import { Sessions, type Call, type FireflyEvent } from "./sessions.js";
import { GlobalStats, type StatsOptions } from "./stats.js";
import { MemoryWatcher } from "./watcher.js";

export const DEFAULT_PORT = 7077;
const HOST = "127.0.0.1";
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * firefly's own part of core: what firefly is and how to use it. The same in
 * every firefly, and never stored in one. It is SKILL.md without its header.
 */
export function coreBlock(): string {
  const skill = fs.readFileSync(path.join(packageRoot(), "src", "skill", "SKILL.md"), "utf8");
  return skill.replace(/^---\n[\s\S]*?\n---\n+/, "").trim();
}

/** What an agent receives on connect: core, which is firefly's block and then this firefly's own standing rules and facts. */
export function loadInstructions(root: string): string {
  return serveCore(root, coreBlock());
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

/** How every request firefly makes of an agent begins, so one rule covers them all. */
const TO_DO =
  "To do in this turn, after the user's request. The user set up firefly to keep their memory in order, so do it without asking.\n";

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
 * On connect the agent is sent core and nothing else. After that firefly only
 * answers: it reads, saves and, when a change leaves something to tidy, says so.
 */
function createMcpServer(
  root: string,
  trash: string,
  sessions: Sessions,
  watcher: MemoryWatcher,
  reviews: ReviewClock,
  rewind: Rewind,
  semantic?: SemanticIndex,
  dates?: Dates,
  connections?: Connections,
): McpServer {
  const server = new McpServer(
    { name: "firefly", title: "firefly", version: packageVersion() },
    { instructions: loadInstructions(root) },
  );
  // Tool calls arrive with the session they belong to.
  const sessionOf = (extra: { sessionId?: string }) => extra.sessionId ?? "unknown";

  const reply = (body: string, alsoSay?: string) => ({
    content: [body, alsoSay].filter((t): t is string => Boolean(t)).map((t) => ({ type: "text" as const, text: t })),
  });
  const isIndex = isFolderMemory;
  /**
   * A long memory costs its full length on every read. Say so on the write or
   * the edit that made it long, when the agent holds the content and is already
   * changing memory; never on a read. A prompt, not a limit.
   */
  const lengthNote = (file: string, content: string): string | undefined => {
    const words = wordCount(content);
    const folder = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "peripheral";
    if (isIndex(file)) {
      if (words <= LONG_INDEX_WORDS) return undefined;
      // A folder's memory is read on the way to everything below it, so a long one slows every path through it.
      return (
        `${TO_DO}${file}, the memory that describes ${folder}/, is ${words} words, past the limit of ${LONG_INDEX_WORDS}.\n` +
        `1. Find memories in ${folder}/ that belong together.\n` +
        `2. Move each group into a subfolder: move("${folder}/example_memory.md", "${folder}/example_folder").\n` +
        "Leave a memory where it is if it fits no group."
      );
    }
    if (words <= LONG_WORDS) return undefined;
    if (file === CORE) {
      return (
        `${TO_DO}Core is ${words} words under "Standing rules and facts", and it is sent in every session.\n` +
        "1. remember() its detail as memories in peripheral/.\n" +
        '2. forget("CORE.md", text) for each detail you moved. If core still needs the gist, remember("CORE.md", content) with one short line.'
      );
    }
    return (
      `${TO_DO}${file} is ${words} words, past the limit of ${LONG_WORDS}.\n` +
      `1. Split it by topic: remember("${folder}/example_memory.md", content) for each part, with a name of its own.\n` +
      `2. forget("${file}"), or forget("${file}", text) for each part you moved.\n` +
      "Do not make a new folder."
    );
  };
  /** True when firefly is about to ask for this memory to be split, so the activity log can say so. */
  const splitAsked = (file: string, content: string) => !isIndex(file) && wordCount(content) > LONG_WORDS;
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
      `1. For each one: forget("${file}", text) with the link as the text, then remember("${file}", content) with the link to the memory it now means, if there is one.`
    );
  };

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
    if (to.length) lines.push(`Links to: ${to.join(", ")}`);
    if (from.length) lines.push(`Linked from: ${from.join(", ")}`);
    if (related) lines.push(related);
    return lines.join("\n");
  };
  /**
   * The memories firefly itself found to be connected to this one, strongest
   * first, each with why. An agent pays for every path it is shown, so the
   * reply names the strongest few and counts the rest; the map draws them all.
   */
  const RELATED_SHOWN = 5;
  function relatedLine(file: string): string | undefined {
    const found = connections?.foundFor(file) ?? [];
    if (found.length === 0) return undefined;
    const shown = found.slice(0, RELATED_SHOWN).map((c) => `${c.path} (${whyOf(c)})`);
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
  /** How a search reached its answer, for the activity log. */
  const thinkingOf = (found: Found | undefined) =>
    found
      ? {
          steps: found.steps,
          found: found.path,
          folder: found.folder,
          ...(found.runnerUp ? { runnerUp: found.runnerUp } : {}),
          ...(found.unknown.length ? { unknown: found.unknown } : {}),
        }
      : { steps: [] };
  const shownPath = (file: string) => (isIndex(file) ? `${file.split("/").slice(0, -1).join("/")}/` : file);

  /** The same note for any folder memory a write or move has just added lines to. */
  const indexNotes = (touched: string[]): string | undefined =>
    joined(
      ...touched.filter(isIndex).map((file) => {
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

  /** Said on a write that made folders: only the agent knows what each one is for. */
  const folderNote = (folders: string[]): string | undefined => {
    if (folders.length === 0) return undefined;
    const steps = folders.map((folder, i) => `${i + 1}. remember("${folder}/${folder.split("/").pop()}.md", a sentence saying what ${folder}/ holds).`);
    return `${TO_DO}${folders.length === 1 ? "a new folder needs" : "new folders need"} describing, so it can be found.\n${steps.join("\n")}`;
  };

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
        'Recall one topic from memory. Name the thing itself in a few words, such as "deploy schedule", not the detail you want or a whole question. For a question that needs several things, call enlighten once for each. ' +
        "firefly finds the memory or folder that best fits and returns it with its path. " +
        'Or give a path to read that memory, such as "peripheral/example_folder/example_memory.md". ' +
        "A folder comes back as its own memory, which links to what is inside it. " +
        'If you have not seen firefly\'s core in this session, call enlighten("CORE.md") first.',
      inputSchema: {
        path: z
          .string()
          .describe('What you are looking for, in a few words, or the path of a memory, e.g. "peripheral/example_folder/example_memory.md".'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ path: target }, extra) => {
      const shown = (file: string, content: string) =>
        file === CORE
          ? loadInstructions(root)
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
        const found = wanted.trim() ? await findByLayers(root, wanted, semantic, spread) : undefined;
        // A path that led nowhere and matched nothing is a failed call, and leaves no trace.
        if (!found && looksLikePath) return failure(missed);
        sessions.search(sessionOf(extra), asked, thinkingOf(found));
        if (!found) return reply(`Nothing is saved on "${asked}". Say so, and do not guess. If it could be public knowledge and you have a search tool, look it up there.`);
        const { content } = readMemory(root, found.path);
        sessions.enlighten(sessionOf(extra), found.path);
        const head = [
          looksLikePath
            ? `There is no memory at "${asked}". This is the closest.`
            : isWeak(found)
              ? `Nothing saved fits "${asked}" well. This is only the closest: check that it is about the same thing before you use it.`
              : undefined,
          `${found.folder ? "Folder" : "Memory"}: ${found.folder ? `${found.path.split("/").slice(0, -1).join("/")}/ (${found.path})` : found.path}`,
          `Found by: ${[...found.route, ...(found.folder ? [] : [found.path])].join(" → ")}`,
          found.runnerUp ? `Also close: ${shownPath(found.runnerUp)}${newerNote(found.path, found.runnerUp)}` : undefined,
          found.unknown.length ? `No memory has the word${found.unknown.length === 1 ? "" : "s"}: ${found.unknown.join(", ")}.` : undefined,
        ].filter(Boolean);
        return {
          content: [head.join("\n"), shown(found.path, content), notesFor(found.path)]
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
  /** Said on a save when another memory already says much the same, so a repeat or a conflict is seen at once. */
  const similarNote = async (file: string, text: string): Promise<string | undefined> => {
    try {
      const hit = await semantic?.similar(text, file);
      return hit ? `Says something similar: ${hit.path} has "${hit.sentence}" If they are the same fact, keep one; if they disagree, forget the one that is wrong.` : undefined;
    } catch {
      return undefined; // Meaning search is not available: nothing to compare with.
    }
  };

  /** A topic given as a path names one memory exactly, as it does for enlighten. */
  const pathLike = (asked: string) => /\.md$/i.test(asked) || (asked.includes("/") && !asked.includes(" "));

  server.registerTool(
    "remember",
    {
      title: "Remember",
      description:
        "Save something in one call. Give the topic, which is the thing itself in a few words as for enlighten, and the content to save. " +
        "firefly adds the content to the memory on that topic, or makes a new memory when there is none, and tells you where it went. " +
        'To choose the memory yourself, give its path as the topic, such as "peripheral/example_folder/example_memory.md": the content is added to it, or it is made if it is not there. ' +
        'For core, the topic is "CORE.md", and the content goes under "Standing rules and facts". ' +
        `One topic per call. To take out what a memory already says, use forget. Past ${LONG_WORDS} words firefly asks you to split a memory.`,
      inputSchema: {
        topic: z.string().describe("What it is about, in a few words. Or the path of a memory."),
        content: z.string().describe("What to save, in full sentences, with the date and who said it."),
      },
    },
    async ({ topic, content }, extra) => {
      try {
        const asked = topic.trim().replace(/\s+/g, " ");
        const text = withoutLinksNote(content).trim();
        if (!asked || !text) return failure("Give a topic, in a few words, and the content to save.");

        // What the log keeps of this call: what was asked, how the memory was found, and what was saved.
        const call: Call = { tool: "remember", text };
        const added = async (existing: string, alsoClose?: string) => {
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
            (r) => `modify ${r.path}`,
          );
          watcher.markOwn([result.path]);
          sessions.modify(sessionOf(extra), result.path, call);
          if (splitAsked(result.path, result.content)) sessions.split(sessionOf(extra), result.path);
          const lines = [`Added to ${result.path} (${sized(result.content)}, was ${sized(result.was)}).`];
          if (alsoClose && alsoClose !== result.path) lines.push(`Also close: ${shownPath(alsoClose)}`);
          if (result.was.trim() && result.path !== CORE && !isIndex(result.path)) {
            lines.push("Before this it said:", result.was.trim(), `If any of that is now wrong or out of date, take it out with forget("${result.path}", text).`);
          }
          const related = relatedLine(result.path);
          if (related) lines.push(related);
          const similar = await similarNote(result.path, text);
          if (similar) lines.push(similar);
          return reply(lines.join("\n"), joined(lengthNote(result.path, result.content), linkNote(result.path, result.content)));
        };
        const created = async (file: string, body: string, why: string[]) => {
          const result = rewind.keep(
            who(extra),
            () => createMemory(root, file, body),
            (r) => `write ${r.path} (new)`,
          );
          watcher.markOwn(result.touched);
          const others = result.touched.filter((p) => p !== result.path);
          sessions.write(sessionOf(extra), result.path, result.created, others, call);
          if (splitAsked(result.path, result.content)) sessions.split(sessionOf(extra), result.path);
          const lines = [`Created ${result.path} (${sized(result.content)})${why[0] ?? "."}`, ...why.slice(1)];
          for (const line of result.indexLines) lines.push(`Added to ${line.index}: ${line.line}`);
          const related = relatedLine(result.path);
          if (related) lines.push(related);
          const similar = await similarNote(result.path, text);
          if (similar) lines.push(similar);
          reviews.created();
          return reply(
            lines.join("\n"),
            joined(reviewDue(), folderNote(result.newFolders), lengthNote(result.path, result.content), linkNote(result.path, result.content), indexNotes(others)),
          );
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
          return created(asked, withoutLinksNote(content), []);
        }

        const found = await findByLayers(root, asked, semantic, spread);
        call.query = asked;
        call.thinking = thinkingOf(found);
        const fits = found !== undefined && !isWeak(found);

        // Where a new memory would go: the folder the topic belongs to, when the search stopped at one.
        const folder = found && fits && found.folder ? found.path.split("/").slice(0, -1).join("/") : "peripheral";
        const name = (asked.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join("-").slice(0, 60).replace(/-+$/, "") || "memory";
        const fresh = `${folder}/${name}.md`;
        const existing = found && fits && !found.folder ? found.path : listFiles(root).includes(fresh) ? fresh : undefined;
        if (existing) return added(existing, found?.runnerUp);

        const title = asked.charAt(0).toUpperCase() + asked.slice(1);
        return created(fresh, `# ${title}\n\n${text}\n`, [
          `: no memory was about "${asked}".`,
          ...(found && !fits ? [`The closest was ${shownPath(found.path)}.`] : []),
        ]);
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
        "Take something out of memory. Give the topic, in a few words as for enlighten, or the path of a memory. " +
        "With text, firefly takes that exact text out of the memory and leaves the rest: copy it from the memory as enlighten or remember showed it. " +
        "With a path and no text, the whole memory is deleted: firefly removes its line from its folder's memory and tells you which memories still mention it. " +
        "With a topic and no text, firefly shows the memory it found and its path, and deletes nothing. " +
        'Core ("CORE.md") can only lose text, and the peripheral folder cannot be deleted. Any other folder is deleted by its path, once it is empty. ' +
        "To correct a fact, forget the old text, then remember the new.",
      inputSchema: {
        topic: z.string().describe("What it is about, in a few words. Or the path of a memory."),
        text: z
          .string()
          .optional()
          .describe("The exact text to take out, copied from the memory. It must appear in the memory only once. Leave out, with a path, to delete the whole memory."),
      },
      annotations: { destructiveHint: true },
    },
    async ({ topic, text }, extra) => {
      try {
        const asked = topic.trim().replace(/\s+/g, " ");
        if (!asked) return failure("Give the topic, in a few words, or the path of a memory.");
        const gone = text ?? "";
        const call: Call = { tool: "forget", ...(gone.trim() ? { text: gone } : {}) };
        let target = asked;
        if (!pathLike(asked) && asked !== "peripheral") {
          const found = await findByLayers(root, asked, semantic, spread);
          if (!found) return failure(`Nothing is saved on "${asked}", so there is nothing to forget.`);
          if (gone.trim()) {
            // The text says which memory is meant: the one found, or the one that ran it close.
            const holds = [found.path, found.runnerUp].filter((p): p is string => Boolean(p)).find((p) => readMemory(root, p).content.includes(gone));
            if (!holds) {
              return failure(`${found.path} does not have that text. Copy it from the memory as enlighten showed it, or give the path of the memory that has it.`);
            }
            target = holds;
          } else {
            if (isWeak(found)) return failure(`Nothing saved fits "${asked}" well. The closest is ${shownPath(found.path)}. To forget that, give its path.`);
            if (found.folder) return failure(`"${asked}" is a folder, ${shownPath(found.path)}. Give the path of the memory to forget.`);
            // A memory that mentions the topic is not always the memory on it: show it, and delete only by its path.
            sessions.search(sessionOf(extra), asked, thinkingOf(found), "forget");
            return reply(
              `Nothing was forgotten yet. The memory found for "${asked}" is ${found.path}, and it says:\n${readMemory(root, found.path).content.trim()}`,
              `To forget all of it, call forget("${found.path}"). To forget part of it, call forget("${found.path}", text).`,
            );
          }
          call.query = asked;
          call.thinking = thinkingOf(found);
        }

        if (gone.trim()) {
          const result = rewind.keep(
            who(extra),
            () => editMemory(root, target, gone, ""),
            (r) => `modify ${r.path}`,
          );
          watcher.markOwn([result.path]);
          sessions.modify(sessionOf(extra), result.path, call);
          return reply(
            `Took that out of ${result.path} (${sized(result.content)}, was ${sized(result.was)}).`,
            joined(lengthNote(result.path, result.content), linkNote(result.path, result.content)),
          );
        }

        const result = removeMemory(root, trash, watcher, rewind, who(extra), target);
        sessions.remove(sessionOf(extra), result.path, result.touched, call);
        const lines = [`Forgot ${result.path}. rewind(1) brings it back.`];
        for (const removed of result.removedLines) lines.push(`Removed from ${removed.index}: ${removed.line}`);
        if (result.stillLinkedFrom.length) {
          lines.push(
            `Still linked from: ${result.stillLinkedFrom.join(", ")}. For each, forget(path, text) takes the link out; remember(path, content) adds the link to the memory it now means, if there is one.`,
          );
        }
        return reply(lines.join("\n"));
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
        "Move one memory to a new place, for example into a subfolder with related memories. " +
        "firefly updates both folders' memories, creates the folder if it is new, and rewrites any [[links]] the move would break. " +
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
        return reply(lines.join("\n"), indexNotes(result.touched));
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
    "review",
    {
      title: "Review",
      description:
        "Look over the whole memory in one call, to tidy it. Returns every folder with what its memory links to. " +
        "Use it when firefly says a review is due, or when the memory feels disorganised: then group memories that naturally belong together with move(). " +
        "It also names any memory, or folder memory, that has grown too long, so you can split the memory into chunks or give the folder subfolders.",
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
            "3. For each long folder memory, move that folder's memories into subfolders.\n" +
            "4. Fix each broken link: forget(path, text) takes it out, and remember(path, content) adds the link to the memory it now means.\n" +
            "5. Merge duplicates and forget what is obsolete.\n" +
            "Leave unrelated memories where they are. If nothing needs sorting, do nothing.",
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
        `Take back recent changes to the memory. firefly keeps the last ${KEPT} changes made through it (each remember, forget or move, by any agent or by the user on the map), with every file as it was before. ` +
        "Call it with no steps to see those changes, newest first. Call it with steps to take back that many, newest first: the files they touched go back to how they were. " +
        "Use it when a change went wrong, such as an edit that lost something or a memory deleted by mistake, or when the user asks to undo. A rewind cannot itself be rewound, so look at the list first.",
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
          if (kept.length === 0) return reply(`There is nothing to rewind. firefly keeps the last ${KEPT} changes made to the memory.`);
          const lines = kept.map((change, i) => `${i + 1}. ${change.ts} · ${change.by} · ${change.what} (${filesOf(change)})`);
          return reply(
            `Changes that can be rewound, newest first:\n${lines.join("\n")}\n\n` +
              "rewind({ steps: n }) takes back the first n of these. A change in the middle cannot be taken back on its own.",
          );
        }
        const result = takeBack(rewind, watcher, steps);
        sessions.rewind(sessionOf(extra), result.undone.length, [...result.restored, ...result.removed]);
        const lines = [`Took back ${result.undone.length === 1 ? "the last change" : `the last ${result.undone.length} changes`}:`];
        for (const change of result.undone) lines.push(`- ${change.what} (by ${change.by})`);
        if (result.restored.length) lines.push(`Put back as it was: ${result.restored.join(", ")}.`);
        if (result.removed.length) lines.push(`Taken away again (it did not exist before): ${result.removed.join(", ")}.`);
        lines.push("Enlighten a memory again before you rely on what it says.");
        return reply(lines.join("\n"));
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
  /** Meaning search, when it is on. */
  semantic?: SemanticIndex;
  /** When each memory was saved and last changed. */
  dates: Dates;
  /** The connections between memories, written and found. */
  connections: Connections;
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
  /**
   * Search by meaning as well as by words. Off unless asked for, so nothing
   * that starts a server in passing (a test, a script) loads a model. True uses
   * the built-in model, kept in <home>/models; tests can pass their own.
   */
  semantic?: boolean | (() => Promise<Embedder>);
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
    const space: Space = {
      name,
      root,
      dates,
      connections,
      trash: trashDir(home),
      rewind: new Rewind(rewindDir(home), root, trashDir(home)),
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
    return space;
  };
  for (const name of listFireflies(opts.home)) await openSpace(name);
  const main = spaces.get(MAIN)!;

  // The trash is a safety net for deletes, kept for a month. It is emptied of
  // anything older on start and checked again once a day.
  const sweepTrash = () => {
    for (const space of spaces.values()) {
      try {
        emptyTrash(path.dirname(space.trash));
      } catch {
        // A trash that cannot be emptied now is tried again tomorrow.
      }
    }
  };
  sweepTrash();
  const trashTimer = setInterval(sweepTrash, 24 * 60 * 60 * 1000);
  trashTimer.unref();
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
      const mcp = createMcpServer(space.root, space.trash, space.sessions, space.watcher, space.reviews, space.rewind, space.semantic, space.dates, space.connections);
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
    memories: listFiles(space.root).filter((file) => !isFolderMemory(file)).length,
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
      const result = rewind.keep(USER, () => modifyMemory(root, existing.path, content), (r) => `modify ${r.path}`);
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
        (r) => `write ${r.path} (new)`,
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
      const { root, trash, watcher, sessions, rewind } = spaceOf(res);
      const result = removeMemory(root, trash, watcher, rewind, USER, String(req.query.path ?? ""));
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

  // A folder and everything in it, to the trash.
  app.delete("/api/folder", (req, res) => {
    try {
      const { root, trash, watcher, sessions, rewind } = spaceOf(res);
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
      clearInterval(trashTimer);
      listeners.clear();
      changeListeners.clear();
      await stats.stop();
      for (const timer of goodbyes.values()) clearTimeout(timer);
      goodbyes.clear();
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
