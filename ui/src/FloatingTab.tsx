import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  collapsed: boolean;
}

const MIN_W = 220;
const MIN_H = 120;
const HEADER = 36;
let topLayer = 10;

const clamp = (rect: Rect): Rect => {
  const w = Math.min(Math.max(rect.w, MIN_W), window.innerWidth - 16);
  const h = Math.min(Math.max(rect.h, MIN_H), window.innerHeight - 16);
  // Keep the header reachable: it is how the tab gets moved back.
  const x = Math.min(Math.max(rect.x, 8 - w + 80), window.innerWidth - 80);
  const y = Math.min(Math.max(rect.y, 8), window.innerHeight - HEADER - 8);
  return { ...rect, x, y, w, h };
};

function load(id: string, fallback: Rect): Rect {
  try {
    const saved = JSON.parse(localStorage.getItem(`firefly.tab.${id}`) ?? "null") as Partial<Rect> | null;
    if (saved && typeof saved.x === "number" && typeof saved.y === "number") {
      return clamp({ ...fallback, ...saved });
    }
  } catch {
    // Fall through to the default position.
  }
  return clamp(fallback);
}

interface Props {
  /** Stable name: the tab's position, size and collapsed state are remembered under it. */
  id: string;
  title: string;
  /** Where the tab opens the first time. */
  initial: { x: number; y: number; w: number; h: number; collapsed?: boolean };
  /** Small text or controls shown in the header, right of the title. */
  extra?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
}

/** A small window that floats over the map: drag the header, resize from the corner, collapse to a bar. */
export function FloatingTab({ id, title, initial, extra, onClose, children }: Props) {
  const [rect, setRect] = useState<Rect>(() => load(id, { collapsed: false, ...initial }));
  const [layer, setLayer] = useState(() => ++topLayer);
  const gesture = useRef<{ kind: "move" | "resize"; startX: number; startY: number; from: Rect } | null>(null);

  useEffect(() => {
    localStorage.setItem(`firefly.tab.${id}`, JSON.stringify(rect));
  }, [id, rect]);

  useEffect(() => {
    const onResize = () => setRect((r) => clamp(r));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const begin = (kind: "move" | "resize") => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, select, a, input")) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind, startX: event.clientX, startY: event.clientY, from: rect };
  };

  const move = useCallback((event: PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    setRect(
      clamp(
        g.kind === "move"
          ? { ...g.from, x: g.from.x + dx, y: g.from.y + dy }
          : { ...g.from, w: g.from.w + dx, h: g.from.h + dy },
      ),
    );
  }, []);

  const end = useCallback(() => {
    gesture.current = null;
  }, []);

  return (
    <section
      className={`tab${rect.collapsed ? " collapsed" : ""}`}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.collapsed ? HEADER : rect.h, zIndex: layer }}
      onPointerDownCapture={() => setLayer(++topLayer)}
      aria-label={title}
    >
      <header
        className="tab-head"
        onPointerDown={begin("move")}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => setRect((r) => ({ ...r, collapsed: !r.collapsed }))}
      >
        <span className="tab-title">{title}</span>
        <span className="tab-extra">{extra}</span>
        <button
          type="button"
          className="tab-button"
          aria-label={rect.collapsed ? `Expand ${title}` : `Collapse ${title}`}
          aria-expanded={!rect.collapsed}
          onClick={() => setRect((r) => ({ ...r, collapsed: !r.collapsed }))}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path
              d={rect.collapsed ? "M4 2.5 8 6 4 9.5" : "M2.5 4 6 8 9.5 4"}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        {onClose && (
          <button type="button" className="tab-button" aria-label={`Close ${title}`} onClick={onClose}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </header>
      {!rect.collapsed && (
        <>
          <div className="tab-body">{children}</div>
          <div
            className="tab-grip"
            onPointerDown={begin("resize")}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            aria-hidden="true"
          />
        </>
      )}
    </section>
  );
}
