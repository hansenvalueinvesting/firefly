import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";
import { FLASH_MS, type Graph, type GraphNode, type TrailEdge } from "./api";

const BG = "#0B0B0F";
const DIM = "#3A3A44";
const AMBER = "#FFB347";
const GREEN = "#7CFFB2";
/** People who ask their system for less motion get a still map: glow without movement. */
const STILL = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type MapNode = GraphNode & { x?: number; y?: number; fx?: number; fy?: number };
type MapLink = { source: string | MapNode; target: string | MapNode; type: "hierarchy" | "reference" };

const rgba = (hex: string, alpha: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};
const idOf = (end: string | MapNode) => (typeof end === "string" ? end : end.id);
const edgeKey = (from: string, to: string) => `${from}\n${to}`;
const radiusOf = (node: GraphNode) => (node.root ? 9 : node.kind === "core" ? 7.5 : node.kind === "folder" ? 6.5 : 5);

interface Props {
  graph: Graph;
  /** Lit nodes, oldest first */
  lit: string[];
  /** The most recent enlighten: this node pulses */
  latest: string | null;
  /** Lit edges in the order the agent travelled them */
  trail: TrailEdge[];
  flashes: MutableRefObject<Map<string, number>>;
  /** The node open in the reader */
  selected?: string | null;
  /** Changes when the selected node should be brought into view */
  focus?: number;
  onSelect?: (id: string) => void;
}

export function MemoryMap({ graph, lit, latest, trail, flashes, selected = null, focus = 0, onSelect }: Props) {
  const fg = useRef<ForceGraphMethods<MapNode, MapLink> | undefined>(undefined);
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  const hovered = useRef<string | null>(null);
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
        // INDEX is the centre of the map; CORE sits right beside it.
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
    lit: new Set<string>(),
    latest: null as string | null,
    order: new Map<string, number>(),
    trail: [] as TrailEdge[],
    selected: null as string | null,
  });
  useEffect(() => {
    const order = new Map<string, number>();
    trail.forEach((edge, i) => order.set(edgeKey(edge.from, edge.to), i));
    view.current = { lit: new Set(lit), latest, order, trail, selected };
  }, [lit, latest, trail, selected]);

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

  /** How bright a lit edge is: the newest step is brightest, older steps fade a little. */
  const trailStrength = (index: number) => {
    const total = view.current.trail.length;
    return total <= 1 ? 1 : 0.45 + 0.55 * (index / (total - 1));
  };

  const drawLitLine = (
    ctx: CanvasRenderingContext2D,
    a: { x: number; y: number },
    b: { x: number; y: number },
    index: number,
    scale: number,
    dashed: boolean,
  ) => {
    const strength = trailStrength(index);
    ctx.save();
    ctx.lineCap = "round";
    ctx.setLineDash(dashed ? [4 / scale, 4 / scale] : []);
    // A wide soft line under a thin bright one reads as a glow.
    ctx.strokeStyle = rgba(AMBER, 0.16 * strength);
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.strokeStyle = rgba(AMBER, 0.95 * strength);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // A spark travels along the newest step, showing which way the agent went.
    if (index === view.current.trail.length - 1 && !STILL) {
      const t = (performance.now() % 1600) / 1600;
      ctx.fillStyle = rgba("#FFE3B0", 1);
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

    const index = view.current.order.get(edgeKey(source.id, target.id));
    if (index !== undefined) {
      drawLitLine(ctx, a, b, index, scale, false);
      return;
    }
    ctx.save();
    ctx.strokeStyle = rgba(DIM, reference ? 0.7 : 0.95);
    ctx.lineWidth = reference ? 0.5 : 0.9;
    ctx.setLineDash(reference ? [2.5, 2.5] : []);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }, []);

  /** Steps that follow no drawn edge (a jump straight from the root) get their own dashed line. */
  const drawJumps = useCallback(
    (ctx: CanvasRenderingContext2D, scale: number) => {
      const drawn = new Set(data.links.map((l) => edgeKey(idOf(l.source), idOf(l.target))));
      const seen = new Set<string>();
      view.current.trail.forEach((edge, i) => {
        const key = edgeKey(edge.from, edge.to);
        if (drawn.has(key) || seen.has(key)) return;
        seen.add(key);
        const from = known.current.get(edge.from);
        const to = known.current.get(edge.to);
        if (from?.x === undefined || from.y === undefined || to?.x === undefined || to.y === undefined) return;
        const index = view.current.order.get(key) ?? i;
        drawLitLine(ctx, { x: from.x, y: from.y }, { x: to.x, y: to.y }, index, scale, true);
      });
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
    const isLit = view.current.lit.has(node.id);
    const isLatest = view.current.latest === node.id;
    const isHovered = hovered.current === node.id;
    const isSelected = view.current.selected === node.id;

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

    if (isLit) halo(AMBER, r * (isLatest ? 4.4 : 3.4), isLatest ? 0.42 : 0.3);

    if (isLatest) {
      // The most recent enlighten: rings breathe outward.
      for (const offset of [0, 0.5]) {
        const t = STILL ? 0.25 + offset * 0.7 : (now / 1800 + offset) % 1;
        ctx.strokeStyle = rgba(AMBER, 0.55 * (1 - t));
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
    ctx.fillStyle = isLit ? AMBER : isHovered ? "#565663" : DIM;
    ctx.fill();
    if (flash > 0) {
      shape(ctx, node, r);
      ctx.fillStyle = rgba(GREEN, Math.min(1, flash * 1.3));
      ctx.fill();
    }

    if (node.kind === "core") {
      ctx.strokeStyle = isLit ? rgba(AMBER, 0.75) : rgba("#6A6A78", 0.9);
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
    if (isLit || isHovered || isSelected || flash > 0 || scale > 1.05) {
      const fontSize = Math.max(10 / scale, 3.2);
      ctx.font = `${isLit || isHovered ? 600 : 400} ${fontSize}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = flash > 0 ? GREEN : isLit ? "#FFDCA8" : isHovered ? "#E4E4EA" : "#8A8A96";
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
