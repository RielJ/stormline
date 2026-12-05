import type { Map as MaplibreMap } from "maplibre-gl";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";
import { useMap } from "react-map-gl/maplibre";

import type { LonLat } from "@/shared/api/types";
import { useMapCamera } from "@/shared/map/map-camera";
import { cn } from "@/shared/lib/utils";

/** A point or offset in px. */
export type Offset = { x: number; y: number };

/** Which side of its anchor the card sits on. */
export type AnchoredSide = "right" | "left";

/** The card keeps at least this far inside the visible map area. */
const EDGE_PX = 8;

/**
 * Where the card's top-left corner goes relative to its anchor's screen point: `gap` px to
 * the right of it and centred on it vertically, flipped to the left when it would pass the
 * visible area's right edge, and slid up or down to stay inside it. `area` is the map less
 * what the layout's cards and dock cover. Pure.
 */
function placeBesideAnchor({
  point,
  card,
  area,
  gap,
}: {
  point: Offset;
  card: { width: number; height: number };
  area: { left: number; top: number; right: number; bottom: number };
  gap: number;
}): Offset & { side: AnchoredSide } {
  const fitsRight = point.x + gap + card.width <= area.right - EDGE_PX;
  const fitsLeft = point.x - gap - card.width >= area.left + EDGE_PX;
  const side: AnchoredSide = fitsRight || !fitsLeft ? "right" : "left";
  const x = side === "right" ? gap : -gap - card.width;
  const top = area.top + EDGE_PX - point.y;
  const bottom = area.bottom - EDGE_PX - point.y - card.height;
  // A card taller than the room keeps its top inside.
  const y = Math.max(top, Math.min(bottom, -card.height / 2));
  return { x, y, side };
}

/** Map margins in px, as `useMapCamera().pads()` gives them. */
type Margins = { top: number; right: number; bottom: number; left: number };

function visibleArea(map: MaplibreMap, pad: Margins) {
  const container = map.getContainer();
  return {
    left: pad.left,
    top: pad.top,
    right: container.clientWidth - pad.right,
    bottom: container.clientHeight - pad.bottom,
  };
}

type AnchoredCardProps = Omit<HTMLAttributes<HTMLElement>, "children" | "style"> & {
  /** The map coordinate the card belongs to. */
  position: LonLat;
  /** Gap in px between the anchor and the card's near edge. */
  gap?: number;
  /**
   * When `position` changes, the card glides to its new place over this many ms on this CSS
   * curve, instead of jumping. Camera moves never glide: the card stays on its anchor.
   */
  glide?: { duration: number; ease: string };
  ref?: Ref<HTMLElement>;
  children: ReactNode;
};

/**
 * A card anchored to a map coordinate (contract C6): it sits beside its anchor, follows the
 * camera, and flips sides or slides to stay inside the visible map area (the map less the
 * layout's cards and dock). It is a positioned overlay inside `<Map>` (MapShell's
 * `mapOverlays`), outside MapLibre's canvas container, so clicks and wheel inside it never
 * reach the map. Each camera frame moves it through its own `translate`, never through React
 * state. The Checkpoint card uses it, and 15a reuses it for the Truck card.
 *
 * It sets `data-side` ("right" or "left") and a `transform-origin` at the anchor, so an
 * entrance that scales grows from the marker; a child can take it with `transform-origin:
 * inherit`. A new `position` can glide (`glide`).
 */
export function AnchoredCard({
  position,
  gap = 14,
  glide,
  className,
  children,
  ref: outerRef,
  ...rest
}: AnchoredCardProps) {
  const map = useMap().current?.getMap();
  const camera = useMapCamera();
  const ref = useRef<HTMLElement>(null);
  const placeRef = useRef<(() => void) | null>(null);
  const setRef = useCallback(
    (el: HTMLElement | null) => {
      ref.current = el;
      if (typeof outerRef === "function") outerRef(el);
      else if (outerRef) outerRef.current = el;
    },
    [outerRef],
  );
  // Read in the camera listener without re-subscribing per render.
  const latest = useRef({ position, gap, camera });
  useLayoutEffect(() => {
    latest.current = { position, gap, camera };
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!map || !el) return;
    let size = { width: el.offsetWidth, height: el.offsetHeight };
    const place = () => {
      const { position: at, gap: space, camera: cam } = latest.current;
      const point = map.project(at);
      const { x, y, side } = placeBesideAnchor({
        point,
        card: size,
        area: visibleArea(map, cam.pads().idle),
        gap: space,
      });
      el.style.translate = `${point.x + x}px ${point.y + y}px`;
      el.style.transformOrigin = `${side === "right" ? -space : size.width + space}px ${-y}px`;
      el.dataset.side = side;
    };
    place();
    placeRef.current = place;
    const observer = new ResizeObserver(() => {
      size = { width: el.offsetWidth, height: el.offsetHeight };
      place();
    });
    observer.observe(el);
    map.on("move", place);
    map.on("resize", place);
    return () => {
      placeRef.current = null;
      observer.disconnect();
      map.off("move", place);
      map.off("resize", place);
    };
  }, [map]);

  // A new anchor (Previous or Next) moves the card, gliding if asked; the camera may follow.
  const [lon, lat] = position;
  const placed = useRef<string | null>(null);
  const glideMs = glide?.duration ?? 0;
  const glideEase = glide?.ease ?? "linear";
  useLayoutEffect(() => {
    const el = ref.current;
    const key = `${lon},${lat}`;
    const moved = placed.current !== null && placed.current !== key;
    placed.current = key;
    if (!el || !moved || glideMs <= 0) {
      placeRef.current?.();
      return;
    }
    el.style.transition = `translate ${glideMs}ms ${glideEase}`;
    placeRef.current?.();
    const timer = setTimeout(() => {
      el.style.transition = "";
    }, glideMs);
    return () => {
      clearTimeout(timer);
      el.style.transition = "";
    };
  }, [lon, lat, glideMs, glideEase]);

  return (
    <section
      ref={setRef}
      {...rest}
      className={cn("absolute top-0 left-0 z-20 transition-none", className)}
    >
      {children}
    </section>
  );
}
