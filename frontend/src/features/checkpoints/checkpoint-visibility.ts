// When the Show all Checkpoints chip may appear (spec: Map presentation): only where the
// rendered markers stand apart on screen. Measured from on-screen marker spacing, never from a
// fixed zoom, so it holds for any window size, Route length and Checkpoint interval. Pure.

/** A point in px on the map. */
export type ScreenPoint = { x: number; y: number };

/** The map's visible size in px; points outside it are off screen. */
export type ScreenSize = { width: number; height: number };

/**
 * The centre-to-centre distance two neighbouring Checkpoint markers need on screen to read as
 * separate dots: a marker is 8 px across with a 1.5 px outline, so this leaves a clear gap
 * about one marker wide between them.
 */
export const MIN_MARKER_SPACING_PX = 20;

/**
 * The share of on-screen neighbour pairs that must be at least `MIN_MARKER_SPACING_PX` apart.
 * A few Checkpoints sit close together (a short last leg, a Route that doubles back), and
 * one such pair should not keep the chip away at a zoom where everything else is clear.
 */
export const DISTINCT_SHARE = 0.9;

function onScreen(point: ScreenPoint, size: ScreenSize): boolean {
  return point.x >= 0 && point.y >= 0 && point.x <= size.width && point.y <= size.height;
}

/**
 * Whether the selected Route's Checkpoint markers would not overlap at the current camera.
 * `points` are the Checkpoints projected to the screen, in Route order. Only neighbour pairs
 * with both ends on screen count. With no Checkpoint on screen there is nothing to show
 * (false); with one, nothing can overlap (true).
 */
export function checkpointsDistinct({
  points,
  size,
  minSpacing = MIN_MARKER_SPACING_PX,
  share = DISTINCT_SHARE,
}: {
  points: readonly ScreenPoint[];
  size: ScreenSize;
  minSpacing?: number;
  share?: number;
}): boolean {
  let visible = 0;
  let pairs = 0;
  let apart = 0;
  let previous: ScreenPoint | null = null;
  for (const point of points) {
    const shown = onScreen(point, size);
    if (shown) visible += 1;
    if (shown && previous && onScreen(previous, size)) {
      pairs += 1;
      if (Math.hypot(point.x - previous.x, point.y - previous.y) >= minSpacing) apart += 1;
    }
    previous = point;
  }
  if (visible === 0) return false;
  if (pairs === 0) return true;
  return apart / pairs >= share;
}
