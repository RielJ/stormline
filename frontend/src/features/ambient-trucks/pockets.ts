// Decorative weather pockets: five to seven seeded cell grids painted into the Heatmap's smooth
// Risk zones, then placed in whatever the map shows by moving their image corners. Each
// cycle a pocket starts somewhere new with a fresh size and intensity profile and is painted
// again, once, at that restart (never per frame). Pure; no network, no recorded weather. The
// component copies each new image into the pocket's canvas source.
import { buildRiskZones, type ZoneBounds, type ZoneHeatmap } from "@/features/heatmap/risk-zones";
import { AMBIENT_TIMING } from "./ambient-control.ts";
import { between, createRandom, type Random } from "./fleet.ts";
import { toLonLat, toWorld, type World } from "./micro-trips.ts";
import { POCKET_COLOURS } from "./pocket-colours.ts";

/**
 * One pocket's path. Its look (shape, size, intensity profile) is drawn anew each cycle and
 * painted at the equator; the image is then placed in the view by its corners.
 */
export type PocketSpec = {
  id: number;
  /** The drift per second, as a share of the view's width (x east, y south). */
  drift: World;
  /** One cycle: fade in, drift, fade out, then start over somewhere new. */
  cycleS: number;
  /** Where in its cycle the pocket is at time 0, so pockets fade at different times. */
  phaseS: number;
};

/** A painted pocket: the RGBA image (row 0 north) and the bounds it was painted at. */
export type PocketImage = {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
  bounds: ZoneBounds;
};

/** Paints one pocket's grid; injected so tests can count calls. */
export type PocketPainter = (grid: ZoneHeatmap) => PocketImage | null;

/** The real painter: the Heatmap's own zone builder, in the Risk colours, hour 0. */
export const paintZones: PocketPainter = (grid) => {
  const zones = buildRiskZones(grid, POCKET_COLOURS);
  if (!zones) return null;
  return { width: zones.width, height: zones.height, data: zones.paint(0), bounds: zones.bounds };
};

/** Pocket grids are painted here, where Mercator barely stretches; only the image is reused. */
const PAINT_CELL_DEG = 0.25;

/**
 * How intense a pocket looks. The painter shows Risk level n in its own colour for values
 * n + 0.54 to n + 1.46 (it blends only in a narrow band around n + 0.5), so a peak below 0.46
 * paints green only, below 1.46 green and yellow, below 2.46 up to orange, below 3.46 up to a
 * red core.
 */
export type ProfileName = "calm" | "mild" | "strong" | "severe";
export const PROFILES: readonly {
  name: ProfileName;
  weight: number;
  peak: readonly [number, number];
}[] = [
  { name: "calm", weight: 0.45, peak: [0.3, 0.42] },
  { name: "mild", weight: 0.35, peak: [1.1, 1.4] },
  { name: "strong", weight: 0.15, peak: [2.1, 2.4] },
  { name: "severe", weight: 0.05, peak: [3.1, 3.4] },
];

/**
 * A weighted pick, leaving out the `taken` profiles when another choice exists. Two calm or
 * mild pockets side by side read as quiet weather, so when only strong or severe are free,
 * a taken calm or mild one may repeat rather than push a pocket up the scale.
 */
export function pickProfile(random: Random, taken: ReadonlySet<ProfileName> = new Set()) {
  const free = PROFILES.filter((p) => !taken.has(p.name));
  const quiet = (name: ProfileName) => name === "calm" || name === "mild";
  const from = free.some((p) => quiet(p.name))
    ? free
    : PROFILES.filter((p) => quiet(p.name) || !taken.has(p.name));
  let pick = random() * from.reduce((sum, p) => sum + p.weight, 0);
  for (const profile of from) {
    pick -= profile.weight;
    if (pick < 0) return profile;
  }
  return from[from.length - 1] ?? PROFILES[0]!;
}

/** A blob's outline: each cell's normalised distance from the centre, noise included. */
type BlobShape = { cells: { gx: number; gy: number; r: number }[] };

/** An ellipse of cells around [0, 0] with a little seeded noise on its edge. */
function blobShape(random: Random): BlobShape {
  const rx = Math.round(between(random, [8, 15]));
  const ry = Math.round(between(random, [6, 11]));
  const cells: BlobShape["cells"] = [];
  for (let gy = -ry; gy <= ry; gy++) {
    for (let gx = -rx; gx <= rx; gx++) {
      const r = Math.hypot(gx / rx, gy / ry) + (random() - 0.5) * 0.25;
      if (r <= 1) cells.push({ gx, gy, r });
    }
  }
  return { cells };
}

/** The shape's cells with Risk falling from `peak` at the core to Low at the rim. */
function shapeGrid({ cells }: BlobShape, peak: number): ZoneHeatmap {
  return {
    cell_deg: PAINT_CELL_DEG,
    cells: cells.map(({ gx, gy }) => ({ lon: gx * PAINT_CELL_DEG, lat: gy * PAINT_CELL_DEG })),
    risk: [cells.map(({ r }) => Math.max(0, peak * (1 - r * r)))],
  };
}

/** A soft blob of cells around [0, 0] with `profile`'s intensity. */
export function blob(random: Random, profile: (typeof PROFILES)[number]): ZoneHeatmap {
  return shapeGrid(blobShape(random), between(random, profile.peak));
}

/** How many outlines the pool holds; at most this many images are painted per profile. */
export const SHAPE_POOL = 6;

/** The widest a pocket is (outer painted edge, share of the view's width), and the least. */
export const SIZE: readonly [number, number] = [0.08, 0.2];
/** A pocket's height over its width, per cycle. */
const ASPECT: readonly [number, number] = [0.75, 1.25];

/** Mostly small, sometimes large: the cube of a uniform draw skews it. */
const drawSize = (random: Random) => SIZE[0] + (SIZE[1] - SIZE[0]) * random() ** 3;

/** Five to seven pocket specs from `seed`. */
export function generatePockets(seed: number): PocketSpec[] {
  const random = createRandom(seed ^ 0x5eed);
  const count = 5 + Math.floor(random() * 3);
  return Array.from({ length: count }, (_, i) => {
    const heading = between(random, [-0.35, 0.35]);
    // Weather drifts roughly east, a tenth or so of the view per cycle.
    const speed = between(random, [0.0012, 0.002]);
    const cycleS = between(random, AMBIENT_TIMING.pocket.cycleS);
    return {
      id: i,
      drift: { x: speed * Math.cos(heading), y: -speed * Math.sin(heading) },
      cycleS,
      phaseS: random() * cycleS,
    };
  });
}

/** MapLibre's corner order for an image source: top-left, top-right, bottom-right, bottom-left. */
export type Corners = [[number, number], [number, number], [number, number], [number, number]];

export type PocketFrame = {
  id: number;
  corners: Corners;
  opacity: number;
  /** False while the pocket waits for a clear place on land (nothing shown). */
  shown: boolean;
  profile: ProfileName;
  /** This cycle's painted image; a new object each restart, null while never placed. */
  image: PocketImage | null;
  /** The painted blob's half-size as a share of the image box's half-size. */
  share: World;
};

/**
 * True where the map draws water at [lon, lat], false on land, undefined while it can't tell
 * yet (tiles still loading), null where it never can (off the map: such points don't count).
 * Injected so the field stays pure.
 */
export type WaterCheck = (lon: number, lat: number) => boolean | null | undefined;

export type FrameOptions = {
  /** Boxes ([west, south, east, north]) no pocket may cover, e.g. the landing hero's text. */
  avoid?: readonly ZoneBounds[];
  /** Where the water is; without it every place counts as land. */
  isWater?: WaterCheck;
  /**
   * Bump when the water answers may have changed (the camera moved, tiles loaded): every
   * placed pocket is checked against `isWater` again, once. `isWater` is called only then and
   * when a pocket is placed, never on a plain frame.
   */
  waterVersion?: number;
  /**
   * The camera is moving: keep every placement as it is (they still drift and fade), place
   * nothing new and ask `isWater` nothing. Decisions wait for the camera to settle.
   */
  frozen?: boolean;
};

export type PocketField = {
  pockets: readonly { spec: PocketSpec }[];
  /**
   * Where each pocket is at `seconds` and how visible (0..1 before the layer's own fade),
   * given the visible map `view` ([west, south, east, north]). A pocket the camera has left
   * behind, or zoomed far from its size, starts again inside the view. Still pockets stay
   * where they were placed, fully visible.
   *
   * No pocket's image ever overlaps a box in `avoid` at any point of its drift, and every
   * pocket sits on land: its centre on land and at least `LAND_SHARE` of its blob over land,
   * where its cycle starts and where it ends. A pocket that breaks either rule starts again
   * somewhere that keeps both; one with no such place in view (an all-sea view) stays hidden
   * and looks again every `RETRY_S`.
   */
  frame(seconds: number, view: ZoneBounds, options?: FrameOptions): PocketFrame[];
};

/** The view in world units: x grows east, y grows south. */
type WorldBox = { x0: number; y0: number; x1: number; y1: number };

function worldBox([west, south, east, north]: ZoneBounds): WorldBox {
  const nw = toWorld([west, north]);
  const se = toWorld([east, south]);
  return { x0: nw.x, y0: nw.y, x1: se.x, y1: se.y };
}

/**
 * Where one pocket sits this cycle: when the cycle began (seconds), its centre and size in
 * world units, and the view's width it was sized for.
 */
type Placement = {
  start: number;
  centre: World;
  /** The image box's size; the painted blob is `share` of it. */
  width: number;
  height: number;
  /** The blob's half-size as a share of the image's half-size. */
  share: World;
  /** The blob's outer radius (its larger half-axis), the size it keeps others away by. */
  radius: number;
  scale: number;
  profile: ProfileName;
  /** This cycle's painted image; null while hidden before ever being placed. */
  image: PocketImage | null;
  /** No clear place on land was found: shown at opacity 0 and placed again at `retryAt`. */
  hidden?: boolean;
  retryAt?: number;
  /** Share of the full drift this pocket moves: a small pocket stays on its island. */
  driftScale: number;
  /** Placed by the relaxed land rule (see `landTier`). */
  relaxed?: boolean;
  /** The `waterVersion` this placement was last checked on land at. */
  waterVersion: number;
  /** A check on a new `waterVersion` could not tell yet: check again at this time. */
  recheckAt?: number;
};

/** The least share of a pocket's blob that must lie over land. */
export const LAND_SHARE = 0.85;

/** How far a pocket of `size` (share of the view's width) drifts, as a share of the full drift. */
function driftScaleOf(size: number): number {
  return Math.min(1, Math.max(DRIFT_LEAST, size / DRIFT_FULL_SIZE));
}

/** A hidden pocket, or one the water check could not answer for, looks again this often. */
export const RETRY_S = 1;

/**
 * Where a pocket's blob is sampled for land, as shares of the blob's half-width and
 * half-height: a 7 x 7 grid, less the corners outside the ellipse (37 points). Finer than
 * 5 x 5 so a Great Lake under a blob's edge counts.
 */
const GRID = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9];
const LAND_SAMPLES: readonly World[] = GRID.flatMap((y) =>
  GRID.filter((x) => x * x + y * y <= 1).map((x) => ({ x, y })),
);

/**
 * A drifting pocket's centre is checked for land about every this share of the view's
 * width along its track (small lakes too), at most `DRIFT_SAMPLES` times.
 */
const DRIFT_STEP = 0.004;
const DRIFT_SAMPLES = 60;

/** On land, at sea, or not known yet. */
type Land = boolean | undefined;

/** How well a blob sits on land: the strict rule, only the relaxed one, or neither. */
type LandTier = "strict" | "relaxed" | "none";

/** The least land share of the blob's inner `RELAXED_REACH`, in the relaxed tier. */
export const RELAXED_SHARE = 0.6;
export const RELAXED_REACH = 0.7;

/**
 * Samples a blob (`water` takes a point as shares of its half-size) against the strict rule
 * (`LAND_SHARE` of the whole blob on land) and the relaxed one (`RELAXED_SHARE` of the inner
 * `RELAXED_REACH`). Only samples on the map count: off it nobody sees the tint.
 */
function landTier(water: (u: World) => boolean | null | undefined): LandTier | undefined {
  const count = { wet: 0, seen: 0, innerWet: 0, innerSeen: 0 };
  for (const u of LAND_SAMPLES) {
    const w = water(u);
    if (w === undefined) return undefined;
    if (w === null) continue;
    const inner = Math.hypot(u.x, u.y) <= RELAXED_REACH;
    count.seen++;
    if (inner) count.innerSeen++;
    if (w) {
      count.wet++;
      if (inner) count.innerWet++;
    }
  }
  if (count.wet <= count.seen * (1 - LAND_SHARE)) return "strict";
  if (count.innerWet <= count.innerSeen * (1 - RELAXED_SHARE)) return "relaxed";
  return "none";
}

/**
 * The blob's half-size as a share of its painted image's half-size: the rest of the image is
 * the transparent rim.
 */
export function blobShare(grid: ZoneHeatmap, bounds: ZoneBounds): World {
  const half = grid.cell_deg / 2;
  const lon = Math.max(...grid.cells.map((c) => Math.abs(c.lon))) + half;
  const lat = Math.max(...grid.cells.map((c) => Math.abs(c.lat))) + half;
  const [west, south, east, north] = bounds;
  return {
    x: Math.min(1, lon / ((east - west) / 2)),
    y: Math.min(1, lat / ((north - south) / 2)),
  };
}

/**
 * The same share, known before painting: the zone builder's image reaches 1.5 cells beyond
 * the outermost cell centres (a cell's corner, plus a cell of margin on each side).
 */
export function imageShare(grid: ZoneHeatmap): World {
  const c = grid.cell_deg;
  const lon = Math.max(...grid.cells.map((cell) => Math.abs(cell.lon)));
  const lat = Math.max(...grid.cells.map((cell) => Math.abs(cell.lat)));
  return { x: (lon + c / 2) / (lon + 1.5 * c), y: (lat + c / 2) / (lat + 1.5 * c) };
}

/** True when two world boxes overlap. */
function overlaps(a: WorldBox, b: WorldBox): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** What every placement in one frame is checked against. */
type Context = {
  seconds: number;
  avoid: readonly WorldBox[];
  isWater: WaterCheck | undefined;
  waterVersion: number;
};

/**
 * Visible pockets keep this share of the view's width between their outer painted edges (the
 * green halo included), now and as they drift through their cycles.
 */
export const GAP = 0.04;

/** Pockets this near (share of the view's width) take a profile their neighbours lack. */
const NEIGHBOUR = 0.3;

/** At most this many strong-or-severe pockets, and severe ones, are shown at once. */
export const MAX_STRONG = 2;
export const MAX_SEVERE = 1;

/** The smallest a pocket shrinks to (share of the view's width) to fit between obstacles. */
export const MIN_SIZE = 0.05;

/** A pocket of this size (share of the view's width) drifts the full distance; smaller, less. */
const DRIFT_FULL_SIZE = 0.12;
/** The least share of the full drift: even a tiny pocket moves a little. */
const DRIFT_LEAST = 0.2;

/** How many places a pocket tries before it waits hidden for the next frame. */
const PLACE_TRIES = 32;

/** Outside this share of the view's width a pocket's blob no longer fits the view. */
const FITS: readonly [number, number] = [0.04, 0.4];

/**
 * Places every pocket each cycle: a fresh size, shape and intensity profile, painted once at
 * the restart (never per frame). A frame only moves the image's corners, in Web Mercator so
 * the painted rows stay true.
 */
export function createPocketField({
  seed,
  still,
  painter = paintZones,
}: {
  seed: number;
  /** Reduced motion: pockets stay where they were placed. */
  still: boolean;
  painter?: PocketPainter;
}): PocketField {
  // Each pocket fades in and out at the ends of its own cycle.
  const fadeS = AMBIENT_TIMING.pocket.fadeMs / 1000;
  const ease = AMBIENT_TIMING.pocket.ease.fn;
  const pockets = generatePockets(seed).map((spec) => ({
    spec,
    random: createRandom((seed ^ 0x9e37) + spec.id * 7919),
  }));
  const placements = new Map<number, Placement>();
  // A small pool of outlines, and the images painted from them: one per profile and outline,
  // painted the first time it is wanted and then reused by every cycle (painting costs ~12 ms).
  const shapeRandom = createRandom(seed ^ 0x51a9);
  const shapes = Array.from({ length: SHAPE_POOL }, () => {
    const shape = blobShape(shapeRandom);
    return { shape, share: imageShare(shapeGrid(shape, 1)) };
  });
  const painted = new Map<string, PocketImage | null>();
  function imageFor(profile: (typeof PROFILES)[number], shapeAt: number): PocketImage | null {
    const key = `${profile.name}:${shapeAt}`;
    if (!painted.has(key)) {
      const peak = (profile.peak[0] + profile.peak[1]) / 2;
      painted.set(key, painter(shapeGrid(shapes[shapeAt]!.shape, peak)));
    }
    return painted.get(key) ?? null;
  }

  /**
   * How well pocket `i` placed at `p` sits on land through its cycle. Strict: its centre on
   * land where the cycle starts, ends and at points between (it drifts), and `LAND_SHARE` of
   * its blob at both ends. Relaxed: the same centre rule, but only `RELAXED_SHARE` of the
   * blob's inner `RELAXED_REACH` has to be land, so a faded edge may spill over the coast.
   * Undefined while the water is not known. Stops at the first answer.
   */
  function onLand(i: number, p: Placement, isWater: WaterCheck | undefined): LandTier | undefined {
    if (!isWater) return "strict";
    const { spec } = pockets[i]!;
    const { share } = p;
    const ends = still ? [0] : [0, spec.cycleS];
    let tier: LandTier = "strict";
    // Both ends first: most places at sea fail there, in a few checks.
    for (const at of ends) {
      const d = drifted(i, p, at);
      const water = (u: World) => {
        const [lon, lat] = toLonLat({
          x: p.centre.x + d.x + u.x * share.x * (p.width / 2),
          y: p.centre.y + d.y + u.y * share.y * (p.height / 2),
        });
        return isWater(lon, lat);
      };
      const centre = water({ x: 0, y: 0 });
      if (centre === undefined) return undefined;
      if (centre) return "none";
      const end = landTier(water);
      if (end === undefined) return undefined;
      if (end === "none") return "none";
      if (end === "relaxed") tier = "relaxed";
    }
    const track = trackOnLand(i, p, isWater);
    if (track === undefined) return undefined;
    return track ? tier : "none";
  }

  /** Pocket `i`'s drift from its placement's centre `at` seconds into the cycle. */
  function drifted(i: number, p: Placement, at: number): World {
    const { drift } = pockets[i]!.spec;
    const k = p.scale * p.driftScale;
    return { x: drift.x * k * at, y: drift.y * k * at };
  }

  /**
   * Whether the centre of drifting pocket `i` at `p` stays on land between its cycle's
   * ends, sampled about every `DRIFT_STEP` of the view's width (small lakes too).
   */
  function trackOnLand(i: number, p: Placement, isWater: WaterCheck | undefined): Land {
    if (!isWater || still) return true;
    const { cycleS } = pockets[i]!.spec;
    const end = drifted(i, p, cycleS);
    const travel = Math.hypot(end.x, end.y) / (DRIFT_STEP * p.scale);
    const steps = Math.min(DRIFT_SAMPLES, Math.ceil(travel));
    for (let k = 1; k < steps; k++) {
      const d = drifted(i, p, (k / steps) * cycleS);
      const centre = isWater(...toLonLat({ x: p.centre.x + d.x, y: p.centre.y + d.y }));
      if (centre === undefined) return undefined;
      if (centre) return false;
    }
    return true;
  }

  /** The pocket `i` placed at `p`: its centre `seconds` (absolute) and its drift per second. */
  function track(i: number, p: Placement, seconds: number) {
    const d = drifted(i, p, still ? 0 : Math.max(0, seconds - p.start));
    const { drift } = pockets[i]!.spec;
    return {
      x: p.centre.x + d.x,
      y: p.centre.y + d.y,
      vx: still ? 0 : drift.x * p.scale * p.driftScale,
      vy: still ? 0 : drift.y * p.scale * p.driftScale,
      endsAt: p.start + pockets[i]!.spec.cycleS,
    };
  }

  /**
   * True when pocket `i` starting at `p` would come within `GAP` of another shown pocket's
   * outer edge, now or at any time before either cycle ends (the closest approach of two
   * steady drifts is exact).
   */
  function touches(i: number, p: Placement, seconds: number): boolean {
    const a = track(i, p, seconds);
    for (const [j, { spec }] of pockets.entries()) {
      const q = placements.get(spec.id);
      if (j === i || !q || q.hidden) continue;
      const b = track(j, q, seconds);
      const [dx, dy] = [a.x - b.x, a.y - b.y];
      const [vx, vy] = [a.vx - b.vx, a.vy - b.vy];
      const span = still ? 0 : Math.max(0, Math.min(a.endsAt, b.endsAt) - seconds);
      const vv = vx * vx + vy * vy;
      const t = vv > 0 ? Math.max(0, Math.min(span, -(dx * vx + dy * vy) / vv)) : 0;
      if (Math.hypot(dx + vx * t, dy + vy * t) < p.radius + q.radius + GAP * p.scale) return true;
    }
    return false;
  }

  /** The profiles of the shown pockets near `centre`, so a neighbour looks different. */
  function neighbours(i: number, centre: World, scale: number): Set<ProfileName> {
    const near = new Set<ProfileName>();
    for (const [j, { spec }] of pockets.entries()) {
      const q = placements.get(spec.id);
      if (j === i || !q || q.hidden) continue;
      if (Math.hypot(q.centre.x - centre.x, q.centre.y - centre.y) < NEIGHBOUR * scale)
        near.add(q.profile);
    }
    return near;
  }

  /** The box pocket `i` sweeps from `from` seconds into its cycle to the cycle's end. */
  function sweep(i: number, p: Placement, from: number): WorldBox {
    const a = drifted(i, p, still ? 0 : from);
    const b = drifted(i, p, still ? 0 : pockets[i]!.spec.cycleS);
    const hw = p.width / 2;
    const hh = p.height / 2;
    return {
      x0: p.centre.x + Math.min(a.x, b.x) - hw,
      x1: p.centre.x + Math.max(a.x, b.x) + hw,
      y0: p.centre.y + Math.min(a.y, b.y) - hh,
      y1: p.centre.y + Math.max(a.y, b.y) + hh,
    };
  }

  /**
   * A new place for pocket `i` in `view`: first in its own band of the view's width, then
   * anywhere in view, clear of `avoid` for the whole cycle and on land. Hidden when there is
   * no such place, or the water is not known yet.
   */
  function place(i: number, start: number, view: WorldBox, ctx: Context): Placement {
    const { random } = pockets[i]!;
    const viewWidth = view.x1 - view.x0;
    const viewHeight = view.y1 - view.y0;
    const band = viewWidth / pockets.length;
    // This cycle's look, drawn before any check: the outline, the size and the aspect.
    const shapeAt = Math.floor(random() * SHAPE_POOL);
    const { share } = shapes[shapeAt]!;
    const size = drawSize(random);
    const ratio = between(random, ASPECT);
    // The second half of the tries shrinks the pocket towards MIN_SIZE, so it fits a smaller
    // stretch of land between the sea, the hero and the other pockets.
    const at = (centre: World, tries = 0): Placement => {
      const shrink = Math.max(0, (2 * tries) / PLACE_TRIES - 1);
      const blobW = Math.max(MIN_SIZE, size - (size - MIN_SIZE) * shrink) * viewWidth;
      const blobH = blobW * ratio;
      return {
        start,
        centre,
        width: blobW / share.x,
        height: blobH / share.y,
        share,
        radius: Math.max(blobW, blobH) / 2,
        scale: viewWidth,
        driftScale: driftScaleOf(blobW / viewWidth),
        profile: "calm",
        image: null,
        waterVersion: ctx.waterVersion,
      };
    };
    let placement = at({
      x: view.x0 + band * (i + between(random, [0.2, 0.8])),
      y: view.y0 + viewHeight * between(random, [0.2, 0.8]),
    });
    // The first place on land by the relaxed rule only, kept in case no try meets the strict one.
    let fallback: Placement | undefined;
    for (let tries = 0; ; tries++) {
      if (clear(i, placement, ctx.avoid, 0) && !touches(i, placement, ctx.seconds)) {
        const tier = onLand(i, placement, ctx.isWater);
        if (tier === "strict") return paint(i, placement, shapeAt, ctx);
        if (tier === "relaxed") fallback ??= { ...placement, relaxed: true };
        // The water is not known yet: wait rather than place blindly.
        if (tier === undefined) break;
      }
      if (tries >= PLACE_TRIES) break;
      placement = at(
        {
          x: view.x0 + viewWidth * between(random, [0.1, 0.9]),
          y: view.y0 + viewHeight * between(random, [0.1, 0.9]),
        },
        tries + 1,
      );
    }
    if (fallback) return paint(i, fallback, shapeAt, ctx);
    return { ...placement, hidden: true, retryAt: ctx.seconds + RETRY_S };
  }

  /**
   * Draws `p`'s intensity profile (not the neighbours' again, and within the caps on strong
   * and severe pockets) and takes its image from the pool, painting it if it is the first use.
   */
  function paint(i: number, p: Placement, shapeAt: number, ctx: Context): Placement {
    const { random } = pockets[i]!;
    const profile = capProfile(i, pickProfile(random, neighbours(i, p.centre, p.scale)));
    const image = imageFor(profile, shapeAt);
    if (!image) return { ...p, hidden: true, retryAt: ctx.seconds + RETRY_S };
    return { ...p, profile: profile.name, image };
  }

  /** `profile`, or mild when the shown pockets already have their share of strong ones. */
  function capProfile(i: number, profile: (typeof PROFILES)[number]) {
    let strong = 0;
    let severe = 0;
    for (const [j, { spec }] of pockets.entries()) {
      const q = placements.get(spec.id);
      if (j === i || !q || q.hidden) continue;
      if (q.profile === "severe") severe++;
      if (q.profile === "severe" || q.profile === "strong") strong++;
    }
    const tooMany =
      (profile.name === "severe" && severe >= MAX_SEVERE) ||
      ((profile.name === "severe" || profile.name === "strong") && strong >= MAX_STRONG);
    return tooMany ? PROFILES[1]! : profile;
  }

  /** Pocket `i`'s placement for this frame: kept, or started again somewhere new. */
  function next(i: number, placement: Placement, view: WorldBox, ctx: Context): Placement {
    const { seconds } = ctx;
    const { cycleS } = pockets[i]!.spec;
    if (placement.hidden) {
      // Waiting for a clear place on land, or for the water to be known.
      return seconds >= (placement.retryAt ?? 0) ? place(i, seconds, view, ctx) : placement;
    }
    const into = Math.max(0, seconds - placement.start);
    if (!still && into >= cycleS) {
      // A new cycle starts somewhere new.
      const cycles = Math.floor(into / cycleS);
      return place(i, placement.start + cycles * cycleS, view, ctx);
    }
    if (
      !fits(placement, view, drifted(i, placement, still ? 0 : into)) ||
      !clear(i, placement, ctx.avoid, into)
    ) {
      // Left behind by the camera, or now under something to avoid: start a fresh cycle
      // somewhere clear in view, fading in from now.
      return place(i, seconds, view, ctx);
    }
    if (
      placement.waterVersion !== ctx.waterVersion &&
      seconds >= (placement.recheckAt ?? -Infinity)
    ) {
      // The camera moved or tiles loaded: is it still on land?
      const tier = onLand(i, placement, ctx.isWater);
      if (tier === undefined) return { ...placement, recheckAt: seconds + RETRY_S };
      if (tier === "none" || (tier === "relaxed" && !placement.relaxed))
        return place(i, seconds, view, ctx);
      return { ...placement, waterVersion: ctx.waterVersion, recheckAt: undefined };
    }
    return placement;
  }

  /** True when pocket `i` stays clear of `avoid` from `from` seconds to its cycle's end. */
  function clear(i: number, p: Placement, avoid: readonly WorldBox[], from: number): boolean {
    const box = sweep(i, p, from);
    return !avoid.some((a) => overlaps(box, a));
  }

  /** True while `p` still suits `view`: its centre in view and its size a fair share. */
  function fits(p: Placement, view: WorldBox, offset: World): boolean {
    const x = p.centre.x + offset.x;
    const y = p.centre.y + offset.y;
    const share = (p.width * p.share.x) / (view.x1 - view.x0);
    return (
      x > view.x0 &&
      x < view.x1 &&
      y > view.y0 &&
      y < view.y1 &&
      share >= FITS[0] &&
      share <= FITS[1]
    );
  }

  return {
    pockets: pockets.map(({ spec }) => ({ spec })),
    frame(seconds, bounds, { avoid = [], isWater, waterVersion = 0, frozen = false } = {}) {
      const view = worldBox(bounds);
      const ctx: Context = { seconds, avoid: avoid.map(worldBox), isWater, waterVersion };
      return pockets.map(({ spec }, i) => {
        // The first cycle starts part way through, so pockets fade at different times.
        let placement = placements.get(spec.id) ?? place(i, seconds - spec.phaseS, view, ctx);
        if (!frozen) placement = next(i, placement, view, ctx);
        placements.set(spec.id, placement);
        // Seconds into the cycle; still pockets never move.
        const t = still ? 0 : Math.max(0, seconds - placement.start);
        const offset = drifted(i, placement, t);
        const cx = placement.centre.x + offset.x;
        const cy = placement.centre.y + offset.y;
        const hw = placement.width / 2;
        const hh = placement.height / 2;
        const nw = toLonLat({ x: cx - hw, y: cy - hh });
        const se = toLonLat({ x: cx + hw, y: cy + hh });
        const corners: Corners = [nw, [se[0], nw[1]], se, [nw[0], se[1]]];
        const { profile, image } = placement;
        const shown = !placement.hidden;
        const base = { id: spec.id, corners, shown, profile, image, share: placement.share };
        if (!shown) return { ...base, opacity: 0 };
        if (still) return { ...base, opacity: 1 };
        const fade = Math.min(1, t / fadeS, (spec.cycleS - t) / fadeS);
        return { ...base, opacity: ease(Math.max(0, fade)) };
      });
    },
  };
}

/** True when `stretch` (world units) passes through any pocket's current box. */
export function crossesPocket(stretch: readonly World[], frames: readonly PocketFrame[]): boolean {
  return frames.some(({ corners, shown }) => {
    if (!shown) return false;
    const [nw, , se] = corners;
    const a = toWorld(nw);
    const b = toWorld(se);
    // Only the inner half of the box: the rim of the image is transparent.
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const hx = Math.abs(b.x - a.x) / 4;
    const hy = Math.abs(b.y - a.y) / 4;
    return stretch.some((p) => Math.abs(p.x - cx) <= hx && Math.abs(p.y - cy) <= hy);
  });
}
