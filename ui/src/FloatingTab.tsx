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

function load(id: string | undefined, fallback: Rect): Rect {
  if (id) {
    try {
      const saved = JSON.parse(localStorage.getItem(`firefly.tab.${id}`) ?? "null") as Partial<Rect> | null;
      if (saved && typeof saved.x === "number" && typeof saved.y === "number") {
        return clamp({ ...fallback, ...saved });
      }
    } catch {
      // Fall through to the default position.
    }
  }
  return clamp(fallback);
}

/** The small icon buttons that sit in a tab's header. */
export function TabButton({
  label,
  onClick,
  active,
  danger,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
  /** Shown but unavailable; the label should say why. */
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`tab-button${active ? " active" : ""}${danger ? " danger" : ""}${disabled ? " disabled" : ""}`}
      aria-label={label}
      title={label}
      aria-pressed={active}
      aria-disabled={disabled}
      onClick={disabled ? undefined : onClick}
    >
      {children}
    </button>
  );
}

const Icon = ({ d }: { d: string }) => (
  <svg width="13" height="13" viewBox="0 0 12 12" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
export const CloseIcon = () => <Icon d="M3 3l6 6M9 3l-6 6" />;
export const PencilIcon = () => <Icon d="M2 10l.6-2.5 5.6-5.6a1 1 0 0 1 1.4 0l.5.5a1 1 0 0 1 0 1.4L4.5 9.4 2 10zM7.3 2.8l1.9 1.9" />;
export const MoveIcon = () => <Icon d="M1.8 6h8.2M7.3 3.3L10 6 7.3 8.7M1.8 2.6v6.8" />;
export const PlusIcon = () => <Icon d="M6 2.2v7.6M2.2 6h7.6" />;
export const BinIcon = () => <Icon d="M2.2 3.4h7.6M4.6 3.4V2.3h2.8v1.1M3.2 3.4l.5 6.3h4.6l.5-6.3M5.1 5.2v2.8M6.9 5.2v2.8" />;

interface Props {
  /** Stable name: position, size and collapsed state are remembered under it. Leave out for a tab that should not be remembered. */
  id?: string;
  title: string;
  /** Where the tab opens the first time. */
  initial: { x: number; y: number; w: number; h: number; collapsed?: boolean };
  /** Small text shown in the header, right of the title. */
  extra?: ReactNode;
  /** Icon buttons shown in the header, left of the close button. */
  actions?: ReactNode;
  /** False for a tab that is either open or gone, with no collapsed state. */
  collapsible?: boolean;
  /** Change this to bring the tab in front of the others. */
  raise?: number;
  onClose?: () => void;
  children: ReactNode;
}

/** A small window that floats over the map: drag the header, resize from the corner. */
export function FloatingTab({ id, title, initial, extra, actions, collapsible = true, raise, onClose, children }: Props) {
  const [rect, setRect] = useState<Rect>(() => load(id, { collapsed: false, ...initial }));
  const [layer, setLayer] = useState(() => ++topLayer);
  const gesture = useRef<{ kind: "move" | "resize"; startX: number; startY: number; from: Rect } | null>(null);
  const collapsed = collapsible && rect.collapsed;

  useEffect(() => {
    if (id) localStorage.setItem(`firefly.tab.${id}`, JSON.stringify(rect));
  }, [id, rect]);

  useEffect(() => {
    if (raise !== undefined) setLayer(++topLayer);
  }, [raise]);

  useEffect(() => {
    const onResize = () => setRect((r) => clamp(r));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const begin = (kind: "move" | "resize") => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, select, a, input, textarea")) return;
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

  const toggle = () => setRect((r) => ({ ...r, collapsed: !r.collapsed }));

  return (
    <section
      className={`tab${collapsed ? " collapsed" : ""}`}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: collapsed ? HEADER : rect.h, zIndex: layer }}
      onPointerDownCapture={() => setLayer(++topLayer)}
      aria-label={title}
    >
      <header
        className="tab-head"
        onPointerDown={begin("move")}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={collapsible ? toggle : undefined}
      >
        <span className="tab-title">{title}</span>
        <span className="tab-extra">{extra}</span>
        {actions}
        {collapsible && (
          <button
            type="button"
            className="tab-button"
            aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
            aria-expanded={!collapsed}
            onClick={toggle}
          >
            <Icon d={collapsed ? "M4 2.5 8 6 4 9.5" : "M2.5 4 6 8 9.5 4"} />
          </button>
        )}
        {onClose && (
          <TabButton label={`Close ${title}`} onClick={onClose}>
            <CloseIcon />
          </TabButton>
        )}
      </header>
      {!collapsed && (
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
