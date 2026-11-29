import fs from "node:fs";
import path from "node:path";
import { CORE, INDEX, extractLinks, foldersOf, listFiles, resolveLink } from "./memory.js";

/**
 * The map's data. A folder is represented by its INDEX.md, so a folder node's
 * id is "<folder>/INDEX.md" and the root node's id is "INDEX.md".
 */
export interface GraphNode {
  id: string;
  label: string;
  kind: "folder" | "file" | "core";
  /** The root INDEX.md */
  root?: true;
  /** A folder that has memory in it but no INDEX.md on disk */
  missing?: true;
}

export interface GraphEdge {
  source: string;
  target: string;
  /** hierarchy: folder INDEX → child. reference: a [[link]] in a file → its target. */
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

const indexOf = (folder: string) => (folder ? `${folder}/${INDEX}` : INDEX);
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
    // One edge per pair: a hierarchy edge already covers an INDEX's own link.
    const key = `${source}\n${target}`;
    if (source === target || seenEdges.has(key)) return;
    seenEdges.add(key);
    edges.push({ source, target, type });
  };

  for (const folder of foldersOf(files)) {
    const id = indexOf(folder);
    const node: GraphNode = { id, label: folder ? nameOf(folder) : "INDEX", kind: "folder" };
    if (!folder) node.root = true;
    if (!fileSet.has(id)) node.missing = true;
    nodes.push(node);
    if (folder) addEdge(indexOf(parentOf(folder)), id, "hierarchy");
  }

  for (const file of files) {
    if (nameOf(file) === INDEX) continue;
    nodes.push({
      id: file,
      label: nameOf(file).slice(0, -3),
      kind: file === CORE ? "core" : "file",
    });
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
