import { SHEET_SNAPS, type SheetHeights, type SheetSnap } from "@/shared/layout/layout-metrics";

/**
 * A release at least this fast (px per ms, about 500 px/s) is a flick: the sheet moves on
 * to the next height in the flick's direction instead of the nearest one.
 */
export const FLICK_VELOCITY = 0.5;

/** Where a released sheet goes, and whether it got there by a flick (which may bounce). */
export type SheetSnapTarget = { snap: SheetSnap; flick: boolean };

/**
 * The height a released phone sheet snaps to (spec: Phone results sheet), from its height
 * `position` in px and its release `velocity` in px per ms (positive: growing, the finger
 * moving up). A slow release goes to the nearest height and never bounces. A flick goes to
 * the next height past `position` in its direction and may bounce; a flick past the last
 * height in its direction stays there with no bounce.
 */
export function sheetSnapTarget(
  position: number,
  velocity: number,
  heights: SheetHeights,
): SheetSnapTarget {
  const speed = Number.isFinite(velocity) ? velocity : 0;
  if (Math.abs(speed) >= FLICK_VELOCITY) {
    const ahead =
      speed > 0
        ? SHEET_SNAPS.find((snap) => heights[snap] > position)
        : SHEET_SNAPS.findLast((snap) => heights[snap] < position);
    if (ahead) return { snap: ahead, flick: true };
    return { snap: speed > 0 ? "full" : "peek", flick: false };
  }
  let nearest: SheetSnap = "peek";
  for (const snap of SHEET_SNAPS) {
    if (Math.abs(heights[snap] - position) < Math.abs(heights[nearest] - position)) {
      nearest = snap;
    }
  }
  return { snap: nearest, flick: false };
}
