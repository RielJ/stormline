// Decorative weather pockets: two to four small seeded cell grids painted once each into the
// Heatmap's smooth Risk zones, then drifted by moving their image corners. Pure; no network,
// no recorded weather. The component copies each image into a canvas source once.
import { buildRiskZones, type ZoneBounds, type ZoneHeatmap } from "@/features/heatmap/risk-zones";
import { AMBIENT_TIMING } from "./ambient-control.ts";
import { between, createRandom, type LonLat } from "./fleet.ts";
import { toLonLat, toWorld, type World } from "./micro-trips.ts";
import { POCKET_COLOURS } from "./pocket-colours.ts";

/** One pocket's look and path. Its grid is centred on `centre` at the start of each cycle. */
export type PocketSpec = {
  id: number;
  grid: ZoneHeatmap;
  /** The drift per second, in Web Mercator world units. */
  drift: World;
  /** One cycle: fade in, drift, fade out, then start over where it began. */
  cycleS: number;
  /** Where in its cycle the pocket is at time 0, so pockets fade at different times. */
  phaseS: number;
};

/** A painted pocket: the RGBA image (row 0 north) and where it sits at the cycle's start. */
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

/** Where pocket centres fall: the continental US the landing shows, [west, south, east, north]. */
export const POCKET_AREA: ZoneBounds = [-112, 32, -80, 45];

const CELL_DEG = 0.25;

/**
 * A soft blob of cells around `centre`: an ellipse `radius` cells across, with its Risk value
 * falling from `peak` at the core to Low at the rim, plus a little seeded noise so no two
 * pockets have the same outline.
 */
function blob({
  random,
  centre: [lon, lat],
}: {
  random: () => number;
  centre: LonLat;
}): ZoneHeatmap {
  const rx = Math.round(between(random, [8, 15]));
  const ry = Math.round(between(random, [6, 11]));
  const peak = between(random, [1.3, 3]);
  const cells: ZoneHeatmap["cells"] = [];
  const risk: number[] = [];
  for (let gy = -ry; gy <= ry; gy++) {
    for (let gx = -rx; gx <= rx; gx++) {
      const r = Math.hypot(gx / rx, gy / ry) + (random() - 0.5) * 0.25;
      if (r > 1) continue;
      cells.push({ lon: lon + gx * CELL_DEG, lat: lat + gy * CELL_DEG });
      risk.push(Math.max(0, peak * (1 - r * r)));
    }
  }
  return { cell_deg: CELL_DEG, cells, risk: [risk] };
}

/** Two to four pocket specs from `seed`. */
export function generatePockets(seed: number, area: ZoneBounds = POCKET_AREA): PocketSpec[] {
  const random = createRandom(seed ^ 0x5eed);
  const count = 2 + Math.floor(random() * 3);
  const [west, south, east, north] = area;
  return Array.from({ length: count }, (_, i) => {
    // Spread the centres across the area: one band of longitude each.
    const band = (east - west) / count;
    const centre: LonLat = [
      west + band * (i + between(random, [0.2, 0.8])),
      between(random, [south, north]),
    ];
    const heading = between(random, [-0.35, 0.35]);
    // Weather drifts roughly east, about a degree and a half per cycle.
    const speed = between(random, [0.006, 0.012]) / 360;
    const cycleS = between(random, AMBIENT_TIMING.pocket.cycleS);
    return {
      id: i,
      grid: blob({ random, centre }),
      drift: { x: speed * Math.cos(heading), y: -speed * Math.sin(heading) },
      cycleS,
      phaseS: random() * cycleS,
    };
  });
}

/** MapLibre's corner order for an image source: top-left, top-right, bottom-right, bottom-left. */
export type Corners = [LonLat, LonLat, LonLat, LonLat];

export type PocketFrame = { id: number; corners: Corners; opacity: number };

export type PocketField = {
  pockets: readonly { spec: PocketSpec; image: PocketImage }[];
  /**
   * Where each pocket is at `seconds` and how visible (0..1 before the layer's own fade).
   * Still pockets stay at their spawn place, fully visible.
   */
  frame(seconds: number): PocketFrame[];
};

function cornersOf([west, south, east, north]: ZoneBounds, offset: World): Corners {
  const move = (p: LonLat): LonLat => {
    const w = toWorld(p);
    return toLonLat({ x: w.x + offset.x, y: w.y + offset.y });
  };
  return [move([west, north]), move([east, north]), move([east, south]), move([west, south])];
}

/**
 * Paints every pocket once (here, never again) and returns its per-frame placement. The
 * placement only moves the image's corners, in Web Mercator so the painted rows stay true.
 */
export function createPocketField({
  seed,
  still,
  painter = paintZones,
}: {
  seed: number;
  /** Reduced motion: pockets stay where they were painted. */
  still: boolean;
  painter?: PocketPainter;
}): PocketField {
  // Each pocket fades in and out at the ends of its own cycle.
  const fadeS = AMBIENT_TIMING.pocket.fadeMs / 1000;
  const ease = AMBIENT_TIMING.pocket.ease.fn;
  const pockets = generatePockets(seed).flatMap((spec) => {
    const image = painter(spec.grid);
    return image ? [{ spec, image }] : [];
  });
  return {
    pockets,
    frame(seconds) {
      return pockets.map(({ spec, image }) => {
        if (still) {
          return { id: spec.id, corners: cornersOf(image.bounds, { x: 0, y: 0 }), opacity: 1 };
        }
        const t = (((seconds + spec.phaseS) % spec.cycleS) + spec.cycleS) % spec.cycleS;
        const fade = Math.min(1, t / fadeS, (spec.cycleS - t) / fadeS);
        const offset = { x: spec.drift.x * t, y: spec.drift.y * t };
        return { id: spec.id, corners: cornersOf(image.bounds, offset), opacity: ease(fade) };
      });
    },
  };
}

/** True when `stretch` (world units) passes through any pocket's current box. */
export function crossesPocket(stretch: readonly World[], frames: readonly PocketFrame[]): boolean {
  return frames.some(({ corners }) => {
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
