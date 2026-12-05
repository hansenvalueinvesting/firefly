import fs from "node:fs";
import path from "node:path";
import { CORE, extractLinks, folderMemoryOf, foldersOf, isFolderMemory, listFiles, resolveLink } from "./memory.js";

/**
 * The map's data. A folder is represented by its own memory, so a folder
 * node's id is "<folder>/<name>.md". The top of the memory has none: its node is
 * core, which every session starts from.
 */
export interface GraphNode {
  id: string;
  label: string;
  kind: "folder" | "file" | "core";
  /** Core, the centre of the map */
  root?: true;
  /** A folder that has memory in it but no memory of its own on disk */
  missing?: true;
}

export interface GraphEdge {
  source: string;
  target: string;
  /** hierarchy: folder → child. reference: a [[link]] in a file → its target. */
  type: "hierarchy" | "reference";
}

export interface BrokenLink {
  from: string;
  link: string;
  reason: "not-found" | "ambiguous";
  candidates: string[];
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  broken: BrokenLink[];
}

const indexOf = (folder: string) => (folder ? folderMemoryOf(folder) : CORE);
const parentOf = (p: string) => p.split("/").slice(0, -1).join("/");
const nameOf = (p: string) => p.split("/").pop() ?? p;

export function buildGraph(root: string): Graph {
  const files = listFiles(root);
  const fileSet = new Set(files);
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const broken: BrokenLink[] = [];
  const seenEdges = new Set<string>();

  const addEdge = (source: string, target: string, type: GraphEdge["type"]) => {
    // One edge per pair: a hierarchy edge already covers a folder memory's own link.
    const key = `${source}\n${target}`;
    if (source === target || seenEdges.has(key)) return;
    seenEdges.add(key);
    edges.push({ source, target, type });
  };

  const core: GraphNode = { id: CORE, label: "CORE", kind: "core", root: true };
  if (!fileSet.has(CORE)) core.missing = true;
  nodes.push(core);

  for (const folder of foldersOf(files)) {
    if (!folder) continue;
    const id = indexOf(folder);
    const node: GraphNode = { id, label: nameOf(folder), kind: "folder" };
    if (!fileSet.has(id)) node.missing = true;
    nodes.push(node);
    if (folder) addEdge(indexOf(parentOf(folder)), id, "hierarchy");
  }

  for (const file of files) {
    if (isFolderMemory(file) || file === CORE) continue;
    nodes.push({ id: file, label: nameOf(file).slice(0, -3), kind: "file" });
    addEdge(indexOf(parentOf(file)), file, "hierarchy");
  }

  for (const file of files) {
    let content: string;
    try {
      content = fs.readFileSync(path.join(root, ...file.split("/")), "utf8");
    } catch {
      continue;
    }
    for (const link of extractLinks(content)) {
      const resolved = resolveLink(link, files);
      if (resolved.ok) addEdge(file, resolved.path, "reference");
      else broken.push({ from: file, link, reason: resolved.reason, candidates: resolved.candidates });
    }
  }

  return { nodes, edges, broken };
}
