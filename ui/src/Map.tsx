import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";
import { FLASH_MS, type Graph, type GraphNode, type TrailEdge } from "./api";

const BG = "#0B0B0F";
const DIM = "#3A3A44";
/** Resting memory dots: brighter than the lines so they read on the dark background. */
const NODE = "#70707E";
const AMBER = "#FFB347";
const GREEN = "#7CFFB2";
/** Where a dream has walked. */
const PURPLE = "#B07CFF";
/** People who ask their system for less motion get a still map: glow without movement. */
const STILL = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A memory lights up when the agent reads it, stays bright while that read is
 * fresh, then fades back to dim. The light means "being read now", not "was
 * read at some point this session"; the activity log keeps the history.
 */
const HOLD_MS = 8000;
const FADE_MS = 6000;
/** How bright something enlightened at `at` is right now, from 1 (just read) to 0 (off). */
const glowOf = (at: number | undefined, hold = HOLD_MS, fade = FADE_MS): number => {
  if (at === undefined) return 0;
  const age = Date.now() - at;
  if (age < hold) return 1;
  return Math.max(0, 1 - (age - hold) / fade);
};
/** A dream's walk, once the dream has finished, holds this long and then fades this long. */
const DREAM_HOLD_MS = 5000;
const DREAM_FADE_MS = 5000;
/** A dream with no step for this long is paused: it stays purple but still, until it goes on. */
const DREAM_IDLE_MS = 10 * 60 * 1000;
/** How bright a dream's walk is: steady until it finishes, even while paused, then fading. */
const dreamGlow = (dream: DreamWalk | null): number => (dream ? glowOf(dream.ended ?? Date.now(), DREAM_HOLD_MS, DREAM_FADE_MS) : 0);
/** Whether a dream is taking steps, rather than paused part-way. */
const dreamMoving = (dream: DreamWalk | null): boolean => dream !== null && Date.now() - dream.at < DREAM_IDLE_MS;
/** How bright a walked path is beside the one being walked now. */
const WALKED = 0.6;
/** A colour part-way from one hex colour to another. */
const mix = (from: string, to: string, t: number) => {
  const a = parseInt(from.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const part = (shift: number) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t);
  return `rgb(${part(16)}, ${part(8)}, ${part(0)})`;
};

type MapNode = GraphNode & { x?: number; y?: number; fx?: number; fy?: number };
type MapLink = { source: string | MapNode; target: string | MapNode; type: "hierarchy" | "reference" };

const rgba = (hex: string, alpha: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};
const idOf = (end: string | MapNode) => (typeof end === "string" ? end : end.id);
const edgeKey = (from: string, to: string) => `${from}\n${to}`;
const radiusOf = (node: GraphNode) => (node.root ? 9 : node.kind === "core" ? 7.5 : node.kind === "folder" ? 6.5 : 5);

export interface DreamWalk {
  /** Each memory and folder walked: true for the ones being read now. */
  nodes: Map<string, boolean>;
  /** Each step walked, as "from\nto": true on the way to what is being read now. */
  edges: Map<string, boolean>;
  /** When the dream last took a step. */
  at: number;
  /** When it finished, if it has. */
  ended?: number;
}

interface Props {
  graph: Graph;
  /** When each memory was last lit in the session shown (ms since 1970): read itself, or on the path to a read */
  litAt: Map<string, number>;
  /** The memory read most recently: this node pulses */
  latest: string | null;
  /** The steps along each path, each with when it was lit */
  trail: Array<TrailEdge & { at: number }>;
  /** The way a dream has walked: purple until it ends */
  dream?: DreamWalk | null;
  flashes: MutableRefObject<Map<string, number>>;
  /** The node open in the reader */
  selected?: string | null;
  /** Changes when the selected node should be brought into view */
  focus?: number;
  onSelect?: (id: string) => void;
}

export function MemoryMap({ graph, litAt, latest, trail, dream = null, flashes, selected = null, focus = 0, onSelect }: Props) {
  const fg = useRef<ForceGraphMethods<MapNode, MapLink> | undefined>(undefined);
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  const hovered = useRef<string | null>(null);
  /** For each memory, the memories it links to or is linked from with a [[link]]. */
  const linked = useRef(new Map<string, Set<string>>());
  useEffect(() => {
    const next = new Map<string, Set<string>>();
    const add = (a: string, b: string) => (next.get(a) ?? next.set(a, new Set()).get(a)!).add(b);
    for (const edge of graph.edges) {
      if (edge.type !== "reference") continue;
      add(edge.source, edge.target);
      add(edge.target, edge.source);
    }
    linked.current = next;
  }, [graph]);
  const fitted = useRef(false);

  useEffect(() => {
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Keep the same node objects between updates so the layout does not jump
  // when a memory is added: only new nodes get placed.
  const known = useRef(new Map<string, MapNode>());
  const data = useMemo(() => {
    const parentOf = new Map<string, string>();
    for (const edge of graph.edges) if (edge.type === "hierarchy") parentOf.set(edge.target, edge.source);

    const next = new Map<string, MapNode>();
    for (const node of graph.nodes) {
      const existing = known.current.get(node.id);
      const merged: MapNode = existing ? Object.assign(existing, node) : { ...node };
      if (!node.missing) delete merged.missing;
      next.set(node.id, merged);
    }
    for (const node of next.values()) {
      if (node.x !== undefined) continue;
      if (node.root) {
        // Core is the centre of the map.
        Object.assign(node, { x: 0, y: 0, fx: 0, fy: 0 });
      } else if (node.kind === "core") {
        Object.assign(node, { x: 44, y: -26, fx: 44, fy: -26 });
      } else {
        // A new memory appears next to its folder, then drifts into place.
        const parent = next.get(parentOf.get(node.id) ?? "");
        const angle = Math.random() * Math.PI * 2;
        node.x = (parent?.x ?? 0) + Math.cos(angle) * 30;
        node.y = (parent?.y ?? 0) + Math.sin(angle) * 30;
      }
    }
    known.current = next;

    const links: MapLink[] = graph.edges
      .filter((e) => next.has(e.source) && next.has(e.target))
      .map((e) => ({ source: e.source, target: e.target, type: e.type }));
    return { nodes: [...next.values()], links };
  }, [graph]);

  // Lit state lives in refs: the canvas reads it every frame without React re-rendering.
  const view = useRef({
    litAt: new Map<string, number>(),
    latest: null as string | null,
    /** edge → when the agent last travelled it */
    edgeAt: new Map<string, number>(),
    newestEdges: new Set<string>(),
    trail: [] as Array<TrailEdge & { at: number }>,
    selected: null as string | null,
    dream: null as DreamWalk | null,
  });
  useEffect(() => {
    const edgeAt = new Map<string, number>();
    for (const edge of trail) {
      const key = edgeKey(edge.from, edge.to);
      edgeAt.set(key, Math.max(edgeAt.get(key) ?? 0, edge.at));
    }
    // The whole way from core to the memory read last, walked back from its end.
    const newestEdges = new Set<string>();
    for (let i = trail.length - 1, to = latest; i >= 0 && trail[i]!.to === to; i--) {
      newestEdges.add(edgeKey(trail[i]!.from, trail[i]!.to));
      to = trail[i]!.from;
    }
    view.current = {
      litAt,
      latest,
      edgeAt,
      newestEdges,
      trail,
      selected,
      dream,
    };
  }, [litAt, latest, trail, selected, dream]);

  // Bring the selected node into view when asked (a log entry or a [[link]] was clicked).
  useEffect(() => {
    const node = selected ? known.current.get(selected) : undefined;
    const graphRef = fg.current;
    if (!focus || !graphRef || node?.x === undefined || node.y === undefined) return;
    graphRef.centerAt(node.x, node.y, 600);
    if (graphRef.zoom() < 1.8) graphRef.zoom(1.8, 600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // Spread the layout out, and frame it once the first memory has settled.
  useEffect(() => {
    const graphRef = fg.current;
    if (!graphRef || data.nodes.length === 0) return;
    graphRef.d3Force("charge")?.strength(-320);
    graphRef.d3Force("link")?.distance(64);
    graphRef.d3ReheatSimulation();
    if (fitted.current) return;
    const timer = setTimeout(() => {
      fitted.current = true;
      graphRef.zoomToFit(600, 130);
      // A tiny memory should not fill the screen with three giant dots.
      setTimeout(() => {
        if (graphRef.zoom() > 1.6) graphRef.zoom(1.6, 300);
      }, 650);
    }, 1200);
    return () => clearTimeout(timer);
  }, [data]);

  /** A step the agent took recently: it glows, then fades with the memory it led to. */
  const drawLitLine = (
    ctx: CanvasRenderingContext2D,
    a: { x: number; y: number },
    b: { x: number; y: number },
    strength: number,
    newest: boolean,
    scale: number,
    dashed: boolean,
    color = AMBER,
    spark = "#FFE3B0",
  ) => {
    ctx.save();
    ctx.lineCap = "round";
    ctx.setLineDash(dashed ? [4 / scale, 4 / scale] : []);
    // A wide soft line under a thin bright one reads as a glow.
    ctx.strokeStyle = rgba(color, 0.16 * strength);
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.strokeStyle = rgba(color, 0.95 * strength);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // A spark travels along each step on the way to what is being read now, until that starts to fade.
    if (newest && strength === 1 && !STILL) {
      const t = (performance.now() % 1600) / 1600;
      ctx.fillStyle = rgba(spark, strength);
      ctx.beginPath();
      ctx.arc(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const drawLink = useCallback((link: MapLink, ctx: CanvasRenderingContext2D, scale: number) => {
    const source = link.source as MapNode;
    const target = link.target as MapNode;
    if (source.x === undefined || source.y === undefined || target.x === undefined || target.y === undefined) return;
    const a = { x: source.x, y: source.y };
    const b = { x: target.x, y: target.y };
    const reference = link.type === "reference";

    const key = edgeKey(source.id, target.id);
    const strength = glowOf(view.current.edgeAt.get(key));
    ctx.save();
    // Links between memories stay faint, behind the folder lines. Hovering over a
    // node brings all its lines forward, solid and dotted, and sends the other links further back.
    const over = hovered.current;
    const mine = over !== null && (source.id === over || target.id === over);
    // Hover is white; amber is kept for what firefly lights.
    ctx.strokeStyle = mine ? rgba("#FFFFFF", 0.95) : reference ? rgba("#555562", over ? 0.35 : 0.8) : rgba("#5A5A68", 0.95);
    ctx.lineWidth = mine ? (reference ? 1.1 : 1.3) : reference ? 0.6 : 1;
    if (mine) {
      ctx.shadowColor = rgba("#FFFFFF", 0.9);
      ctx.shadowBlur = 6;
    }
    ctx.setLineDash(reference ? [2.5, 2.5] : []);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
    // A dream's walk stays lit under whatever else is being read.
    const walked = view.current.dream?.edges.get(key);
    const walking = walked === true && dreamMoving(view.current.dream);
    const dreaming = walked === undefined ? 0 : dreamGlow(view.current.dream);
    if (dreaming > 0) drawLitLine(ctx, a, b, dreaming * (walking ? 1 : WALKED), walking, scale, false, PURPLE, "#E6D6FF");
    // The plain line stays underneath, so a fading step settles back into it.
    if (strength > 0) drawLitLine(ctx, a, b, strength, view.current.newestEdges.has(key), scale, false);
  }, []);

  /** Steps that follow no drawn edge (a jump straight from the root) get their own dashed line. */
  const drawJumps = useCallback(
    (ctx: CanvasRenderingContext2D, scale: number) => {
      const drawn = new Set(data.links.map((l) => edgeKey(idOf(l.source), idOf(l.target))));
      const seen = new Set<string>();
      for (const edge of view.current.trail) {
        const key = edgeKey(edge.from, edge.to);
        if (drawn.has(key) || seen.has(key)) continue;
        seen.add(key);
        const strength = glowOf(view.current.edgeAt.get(key));
        if (strength === 0) continue;
        const from = known.current.get(edge.from);
        const to = known.current.get(edge.to);
        if (from?.x === undefined || from.y === undefined || to?.x === undefined || to.y === undefined) continue;
        drawLitLine(ctx, { x: from.x, y: from.y }, { x: to.x, y: to.y }, strength, view.current.newestEdges.has(key), scale, true);
      }
    },
    [data],
  );

  const shape = (ctx: CanvasRenderingContext2D, node: MapNode, r: number) => {
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    ctx.beginPath();
    if (node.kind === "folder") {
      // Folders are rounded squares; files are circles.
      const s = r * 0.92;
      ctx.roundRect(x - s, y - s, s * 2, s * 2, s * 0.34);
    } else {
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
  };

  const drawNode = useCallback((node: MapNode, ctx: CanvasRenderingContext2D, scale: number) => {
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    const r = radiusOf(node);
    const now = performance.now();
    const glow = glowOf(view.current.litAt.get(node.id));
    const isLit = glow > 0;
    const isLatest = isLit && view.current.latest === node.id;
    const walked = view.current.dream?.nodes.get(node.id);
    const walking = walked === true && dreamMoving(view.current.dream);
    const dreaming = walked === undefined ? 0 : dreamGlow(view.current.dream) * (walking ? 1 : WALKED);
    const isHovered = hovered.current === node.id;
    const isSelected = view.current.selected === node.id;
    const isLinked = hovered.current !== null && (linked.current.get(hovered.current)?.has(node.id) ?? false);

    const flashEnd = flashes.current.get(node.id);
    let flash = 0;
    if (flashEnd !== undefined) {
      if (flashEnd <= now) flashes.current.delete(node.id);
      else flash = (flashEnd - now) / FLASH_MS;
    }

    const halo = (color: string, reach: number, alpha: number) => {
      const gradient = ctx.createRadialGradient(x, y, r * 0.6, x, y, reach);
      gradient.addColorStop(0, rgba(color, alpha));
      gradient.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(x, y, reach, 0, Math.PI * 2);
      ctx.fill();
    };

    if (walking && dreaming > 0) {
      // Being read in the dream now: it breathes.
      const breath = STILL ? 0.5 : 0.5 + 0.5 * Math.sin(now / 450);
      halo(PURPLE, r * (3.2 + breath), 0.45 * dreaming);
    }
    if (isLit) halo(AMBER, r * (isLatest ? 4.4 : 3.4), (isLatest ? 0.42 : 0.3) * glow);

    if (isLatest) {
      // The most recent enlighten: rings breathe outward.
      for (const offset of [0, 0.5]) {
        const t = STILL ? 0.25 + offset * 0.7 : (now / 1800 + offset) % 1;
        ctx.strokeStyle = rgba(AMBER, 0.55 * (1 - t) * glow);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, r + 2 + t * r * 2.6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (flash > 0) {
      halo(GREEN, r * 5, 0.5 * flash);
      ctx.strokeStyle = rgba(GREEN, flash);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, r + 3 + (1 - flash) * r * 3, 0, Math.PI * 2);
      ctx.stroke();
    }

    shape(ctx, node, r);
    ctx.fillStyle = isLit ? mix(NODE, AMBER, glow) : dreaming > 0 ? mix(NODE, PURPLE, dreaming) : isHovered ? "#A4A4B2" : isLinked ? "#E8E8F0" : NODE;
    ctx.fill();
    if (flash > 0) {
      shape(ctx, node, r);
      ctx.fillStyle = rgba(GREEN, Math.min(1, flash * 1.3));
      ctx.fill();
    }

    if (node.kind === "core") {
      ctx.strokeStyle = isLit ? mix("#8E8E9C", AMBER, glow) : dreaming > 0 ? mix("#8E8E9C", PURPLE, dreaming) : rgba("#8E8E9C", 0.9);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, r + 2.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (isSelected) {
      // Open in the reader: a quiet white outline.
      ctx.strokeStyle = rgba("#FFFFFF", 0.85);
      ctx.lineWidth = 1.1;
      shape(ctx, node, r + (node.kind === "core" ? 4.6 : 2.4));
      ctx.stroke();
    }
    if (node.missing) {
      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.strokeStyle = rgba("#9A9AA8", 0.8);
      ctx.lineWidth = 0.8;
      shape(ctx, node, r + 2);
      ctx.stroke();
      ctx.restore();
    }

    // Names: always for lit, flashing and hovered nodes; for the rest unless zoomed far out.
    if (isLit || (walking && dreaming > 0) || isHovered || isLinked || isSelected || flash > 0 || scale > 1.05) {
      const fontSize = Math.max(10 / scale, 3.2);
      ctx.font = `${glow > 0.4 || isHovered ? 600 : 400} ${fontSize}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = flash > 0 ? GREEN : isLit ? mix("#8A8A96", "#FFDCA8", glow) : walking && dreaming > 0 ? mix("#8A8A96", "#E6D6FF", dreaming) : isHovered ? "#E4E4EA" : isLinked ? "#E4E4EA" : "#8A8A96";
      ctx.fillText(node.label, x, y + r + 4);
    }
  }, [flashes]);

  const paintHitArea = useCallback((node: MapNode, color: string, ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(node.x ?? 0, node.y ?? 0, radiusOf(node) + 4, 0, Math.PI * 2);
    ctx.fill();
  }, []);

  return (
    <div className="map">
      <ForceGraph2D<MapNode, MapLink>
        ref={fg}
        width={size.width}
        height={size.height}
        graphData={data}
        backgroundColor={BG}
        nodeLabel={() => ""}
        nodeRelSize={5}
        nodeCanvasObject={drawNode}
        nodePointerAreaPaint={paintHitArea}
        linkCanvasObjectMode={() => "replace"}
        linkCanvasObject={drawLink}
        onRenderFramePre={drawJumps}
        autoPauseRedraw={false}
        cooldownTime={4000}
        warmupTicks={40}
        minZoom={0.3}
        maxZoom={8}
        onNodeHover={(node) => {
          hovered.current = node?.id ?? null;
          document.body.style.cursor = node ? "pointer" : "";
        }}
        onNodeClick={(node) => onSelect?.(node.id)}
      />
    </div>
  );
}
