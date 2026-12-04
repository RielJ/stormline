import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { SHEET_PEEK } from "@/shared/layout/layout-metrics";

const SNAPS = ["peek", "half", "full"] as const;
type Snap = (typeof SNAPS)[number];

/** The map the full sheet leaves visible above it, and the room kept for the status pill. */
const MAP_SLIVER = 56;
/** A handle drag shorter than this is a press: it cycles the snaps. */
const DRAG_SLOP_PX = 6;

function useViewportHeight(): number {
  const [height, setHeight] = useState(() => window.innerHeight);
  useEffect(() => {
    const onResize = () => setHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return height;
}

function snapHeights(viewportHeight: number, dockReach: number): Record<Snap, number> {
  const room = Math.max(SHEET_PEEK, viewportHeight - dockReach - MAP_SLIVER);
  return { peek: SHEET_PEEK, half: Math.max(SHEET_PEEK, Math.round(room / 2)), full: room };
}

type PhoneSheetProps = {
  children: ReactNode;
  /** Hidden (slid down and inert) while a playback runs. */
  hidden: boolean;
  /** What the Route timeline dock takes off the bottom; 0 when there is no dock yet. */
  dockReach: number;
};

/**
 * The phone layout's cards (below 768 px): one sheet above the dock that drags between
 * peek, half and full. Its handle is also a button that cycles the snaps from the keyboard.
 */
export function PhoneSheet({ children, hidden, dockReach }: PhoneSheetProps) {
  const viewportHeight = useViewportHeight();
  const heights = snapHeights(viewportHeight, dockReach);
  const [snap, setSnap] = useState<Snap>("half");
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const drag = useRef<{ y: number; start: number; moved: boolean } | null>(null);
  // The click that ends a drag must not also cycle the snaps.
  const dragged = useRef(false);

  const height = dragHeight ?? heights[snap];
  const next = SNAPS[(SNAPS.indexOf(snap) + 1) % SNAPS.length] ?? "peek";

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    drag.current = { y: e.clientY, start: heights[snap], moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) < DRAG_SLOP_PX) return;
    d.moved = true;
    setDragHeight(Math.min(heights.full, Math.max(SHEET_PEEK, d.start - dy)));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    dragged.current = d?.moved ?? false;
    if (!d?.moved || dragHeight === null) return;
    // Snap to the nearest height.
    const nearest = SNAPS.reduce((best, s) =>
      Math.abs(heights[s] - dragHeight) < Math.abs(heights[best] - dragHeight) ? s : best,
    );
    setSnap(nearest);
    setDragHeight(null);
  };

  return (
    <section
      aria-label="Trip and recommendation"
      data-testid="phone-sheet"
      data-snap={snap}
      inert={hidden}
      className="cinema-down floating-card absolute inset-x-2 z-20 flex flex-col overflow-hidden rounded-b-none"
      style={{
        bottom: "var(--dock-reach)",
        height,
        transition: dragHeight === null ? undefined : "none",
      }}
    >
      <button
        type="button"
        aria-label={`Resize sheet: now ${snap}, press for ${next}`}
        className="flex h-6 flex-none touch-none cursor-grab items-center justify-center"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
          setDragHeight(null);
        }}
        onClick={() => {
          if (!dragged.current) setSnap(next);
          dragged.current = false;
        }}
      >
        <span aria-hidden className="h-1 w-10 rounded-full bg-slate-300" />
      </button>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">{children}</div>
    </section>
  );
}
