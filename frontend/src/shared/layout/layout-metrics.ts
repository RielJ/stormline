// The floating layout's sizes (approved v6 "Day shift" prototype), shared by the page, the
// camera moves and the E2E projector. Pure: no DOM reads.
export type Padding = { top: number; right: number; bottom: number; left: number };
export type Size = { width: number; height: number };

/** Below this width the cards become a bottom sheet (Tailwind's `md`). */
export const PHONE_MAX_WIDTH = 767;

/**
 * The route-lane dock's height and its gap to the window's bottom edge. A phone's dock shows
 * every lane (`phone`, also what the layout reserves) or, below a results sheet at its peek,
 * only the selected Route's lane (`phoneCompact`).
 */
export const DOCK = {
  desktop: { height: 220, gap: 12 },
  phone: { height: 150, gap: 8 },
  phoneCompact: { height: 96, gap: 8 },
} as const;

/** The desktop dock's control bar height: all that shows of a collapsed dock. */
export const DOCK_HEADER_PX = 50;

/**
 * How much of the phone sheet shows above the dock at its lowest snap: the drag handle and
 * height buttons, the leading Route label, its reason and its total time.
 */
export const SHEET_PEEK = 132;

/**
 * What the full phone sheet leaves clear above it, below the top safe-area inset: the
 * Stormline mark and the map controls (both 16 px from the top, 40 px tall) plus a gap.
 */
export const SHEET_TOP_CLEAR = 64;

/** The phone sheet's three heights, lowest first. */
export const SHEET_SNAPS = ["peek", "half", "full"] as const;
export type SheetSnap = (typeof SHEET_SNAPS)[number];
/** Each snap's height in px, measured from the sheet's bottom edge (the dock's top). */
export type SheetHeights = Readonly<Record<SheetSnap, number>>;

/**
 * The sheet's heights for `room` px between the dock and the clear band at the top: full
 * takes all of it, half about half, and peek `SHEET_PEEK`. A room shorter than the peek
 * squeezes all three to it.
 */
export function sheetHeights(room: number): SheetHeights {
  const full = Math.max(0, Math.round(room));
  const peek = Math.min(SHEET_PEEK, full);
  return { peek, half: Math.max(peek, Math.round(full / 2)), full };
}

export function isPhone(viewport: Size): boolean {
  return viewport.width <= PHONE_MAX_WIDTH;
}

/** The dock's height plus its bottom gap: what it takes off the map's bottom edge. */
export function dockReach(viewport: Size): number {
  return dockReachFor(isPhone(viewport));
}

/**
 * `dockReach` for a layout already known to be phone or desktop. `collapsed` is the desktop
 * dock folded to its control bar: the map overlays above it follow, but the camera paddings
 * (`cameraPads`) never do. A phone dock never collapses.
 */
export function dockReachFor(phone: boolean, collapsed = false): number {
  if (phone) return DOCK.phone.height + DOCK.phone.gap;
  const dock = DOCK.desktop;
  return (collapsed ? DOCK_HEADER_PX : dock.height) + dock.gap;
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
