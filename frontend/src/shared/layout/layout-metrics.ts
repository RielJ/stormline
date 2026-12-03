// The floating layout's sizes (approved v6 "Day shift" prototype), shared by the page, the
// camera moves and the E2E projector. Pure: no DOM reads.
export type Padding = { top: number; right: number; bottom: number; left: number };
export type Size = { width: number; height: number };

/** Below this width the cards become a bottom sheet (Tailwind's `md`). */
export const PHONE_MAX_WIDTH = 767;

/** The route-lane dock's height and its gap to the window's bottom edge. */
export const DOCK = { desktop: { height: 220, gap: 12 }, phone: { height: 150, gap: 8 } } as const;

/** How much of the phone sheet shows above the dock at its lowest snap. */
export const SHEET_PEEK = 132;

export function isPhone(viewport: Size): boolean {
  return viewport.width <= PHONE_MAX_WIDTH;
}

/** The dock's height plus its bottom gap: what it takes off the map's bottom edge. */
export function dockReach(viewport: Size): number {
  return dockReachFor(isPhone(viewport));
}

/** `dockReach` for a layout already known to be phone or desktop. */
export function dockReachFor(phone: boolean): number {
  const dock = phone ? DOCK.phone : DOCK.desktop;
  return dock.height + dock.gap;
}

export type CameraPads = {
  /** The overview, framed between the cards and above the dock. */
  idle: Padding;
  /** Play all: the cards are away, only the dock and the status pill stay. */
  cine: Padding;
  /** Drive's follow camera: the truck sits above the dock. */
  follow: Padding;
  zero: Padding;
};

/** The camera paddings for a window of `viewport`: v6's IDLE/CINE/FOLLOW pads. */
export function cameraPads(viewport: Size): CameraPads {
  const dock = dockReach(viewport);
  const zero = { top: 0, right: 0, bottom: 0, left: 0 };
  if (isPhone(viewport)) {
    return {
      idle: { top: 72, bottom: dock + SHEET_PEEK + 16, left: 24, right: 24 },
      cine: { top: 72, bottom: dock + 24, left: 24, right: 24 },
      follow: { top: 140, bottom: dock, left: 0, right: 0 },
      zero,
    };
  }
  return {
    idle: { top: 80, bottom: dock + 40, left: 456, right: 400 },
    cine: { top: 90, bottom: dock + 50, left: 90, right: 90 },
    follow: { top: 160, bottom: dock, left: 0, right: 0 },
    zero,
  };
}

/** The share of the map each padding may take at most, so a narrow map still frames. */
const MAX_PAD_SHARE = 0.6;

/**
 * Shrink `pad` so it leaves at least 40% of a `map`-sized map clear on each axis: MapLibre
 * refuses to fit a box padded past the map.
 */
export function fitPadding(pad: Padding, map: Size): Padding {
  const sx = Math.min(1, (map.width * MAX_PAD_SHARE) / Math.max(1, pad.left + pad.right));
  const sy = Math.min(1, (map.height * MAX_PAD_SHARE) / Math.max(1, pad.top + pad.bottom));
  return {
    top: pad.top * sy,
    bottom: pad.bottom * sy,
    left: pad.left * sx,
    right: pad.right * sx,
  };
}
