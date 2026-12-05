/** A point in px from the map container's top-left corner. */
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

/** The height v6 ("Day shift") keeps clear for its route-lane dock, gap included. */
export const V6_DOCK_HEIGHT = 232;

/** The card keeps this far from the container's edges and the dock. */
const EDGE = 8;
/** Gap between the pointer and the card beside it. */
const GAP = 18;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

type Placement = {
  /** Size of the map container the card is positioned in. */
  container: Size;
  /** The card's rendered size. */
  card: Size;
  /** Height kept clear at the bottom of the container: the dock and its gap, or 0. */
  dockHeight: number;
};

/**
 * Where the card's top-left corner goes for a pointer on the map: 18 px right of it, or
 * left of it when it would pass the right edge, centred on it vertically, and kept 8 px
 * inside the container and above the dock. A card too tall for the room keeps its top on
 * screen.
 */
export function placeNear({
  pointer,
  container,
  card,
  dockHeight,
}: Placement & { pointer: Point }): Point {
  const right = pointer.x + GAP;
  const x = right + card.width > container.width - EDGE ? pointer.x - card.width - GAP : right;
  const y = clamp(
    pointer.y - card.height / 2,
    EDGE,
    container.height - dockHeight - card.height - EDGE,
  );
  return { x: Math.max(EDGE, x), y: Math.max(EDGE, y) };
}

/**
 * Where the card's top-left corner goes for a pointer over a dock lane at `pointerX`
 * (px from the container's left edge): centred on it, 8 px above the dock and inside the
 * container's left and right edges.
 */
export function placeAboveDock({
  pointerX,
  container,
  card,
  dockHeight,
}: Placement & { pointerX: number }): Point {
  return {
    x: clamp(pointerX - card.width / 2, EDGE, container.width - card.width - EDGE),
    y: Math.max(EDGE, container.height - dockHeight - card.height - EDGE),
  };
}

/**
 * Where the card's top-left corner goes for a pointer over a surface beside the map (a Route
 * tab on the right card): beside the surface's horizontal span `clear` (px from the
 * container's left edge) so it never covers it, on its left when there is room and else on
 * its right, centred on the pointer vertically like `placeNear`.
 */
export function placeBeside({
  pointerY,
  clear,
  container,
  card,
  dockHeight,
}: Placement & { pointerY: number; clear: { left: number; right: number } }): Point {
  const left = clear.left - GAP - card.width;
  const x = left >= EDGE ? left : clear.right + GAP;
  const y = clamp(
    pointerY - card.height / 2,
    EDGE,
    container.height - dockHeight - card.height - EDGE,
  );
  return {
    x: clamp(x, EDGE, Math.max(EDGE, container.width - card.width - EDGE)),
    y: Math.max(EDGE, y),
  };
}
