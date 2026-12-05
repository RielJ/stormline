import type { LonLat } from "@/shared/api/types";

/**
 * Local road snap for a provisional pin: the nearest point on a drivable road the base map
 * has already drawn. It works only on features from `map.queryRenderedFeatures` over the
 * loaded vector tiles' `transportation` layers, so it never fetches a tile and never calls an
 * API. With no road geometry loaded it offers nothing.
 */

/** OpenMapTiles `transportation` classes a truck can drive. */
export const DRIVABLE_CLASSES: ReadonlySet<string> = new Set([
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "minor",
  "service",
]);

/** Classes and subclasses that are never offered, even under a drivable class. */
export const EXCLUDED_KINDS: ReadonlySet<string> = new Set([
  "path",
  "footway",
  "cycleway",
  "track",
  "steps",
]);

/** The OpenMapTiles source layer the roads come from. */
export const ROAD_SOURCE_LAYER = "transportation";

/** A snap point must be within this many screen pixels of the click... */
export const SNAP_MAX_PX = 48;
/** ...and within this many metres of it. */
export const SNAP_MAX_M = 250;

/** The parts of a MapLibre rendered feature this reads. */
export type RoadFeature = {
  sourceLayer?: string;
  properties: Record<string, unknown> | null;
  geometry: { type: string; coordinates?: unknown };
};

export type ScreenPoint = { x: number; y: number };

/** Lon/lat to screen pixels, as the map draws now (`map.project`). */
export type Project = (position: LonLat) => ScreenPoint;

export type RoadPoint = {
  /** The point on the road, [lon, lat]. */
  position: LonLat;
  /** Ground distance from the click, in metres. */
  distanceM: number;
  /** Screen distance from the click, in pixels. */
  distancePx: number;
};

const EARTH_RADIUS_M = 6_371_008.8;

/** Great-circle distance between two [lon, lat] points, in metres. */
export function metresBetween(a: LonLat, b: LonLat): number {
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLon = (b[0] - a[0]) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** A road a truck can drive: a drivable class, and neither it nor its subclass excluded. */
export function isDrivable(feature: RoadFeature): boolean {
  if (feature.sourceLayer !== undefined && feature.sourceLayer !== ROAD_SOURCE_LAYER) return false;
  const props = feature.properties ?? {};
  const cls = text(props.class);
  if (cls === null || !DRIVABLE_CLASSES.has(cls)) return false;
  const sub = text(props.subclass);
  return sub === null || !EXCLUDED_KINDS.has(sub);
}

function isLonLat(value: unknown): value is LonLat {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number"
  );
}

/** The feature's lines as lists of positions; anything else (points, polygons) gives none. */
function linesOf(geometry: RoadFeature["geometry"]): LonLat[][] {
  const coords = geometry.coordinates;
  if (!Array.isArray(coords)) return [];
  if (geometry.type === "LineString") return [coords.filter(isLonLat)];
  if (geometry.type === "MultiLineString") {
    return coords.map((line: unknown) => (Array.isArray(line) ? line.filter(isLonLat) : []));
  }
  return [];
}

/** The closest point to `p` on segment a-b, as a fraction 0..1 along it. */
function closestFraction(p: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) return 0;
  return Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
}

/**
 * The nearest point on a drivable road to `click`, or null. A point is offered only when it
 * is within 48 screen pixels and 250 metres of the click. `roads` are rendered features from
 * the loaded `transportation` layers; `project` is the map's projection right now.
 */
export function nearestRoadPoint(
  click: LonLat,
  roads: readonly RoadFeature[],
  project: Project,
): RoadPoint | null {
  const at = project(click);
  let best: RoadPoint | null = null;
  for (const road of roads) {
    if (!isDrivable(road)) continue;
    for (const line of linesOf(road.geometry)) {
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i];
        const b = line[i + 1];
        if (!a || !b) continue;
        const pa = project(a);
        const pb = project(b);
        const t = closestFraction(at, pa, pb);
        const screen = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
        const distancePx = Math.hypot(screen.x - at.x, screen.y - at.y);
        if (distancePx > SNAP_MAX_PX) continue;
        // A straight blend of the ends: within a 250 m snap the Mercator curve is negligible.
        const position: LonLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const distanceM = metresBetween(click, position);
        if (distanceM > SNAP_MAX_M) continue;
        if (!best || distancePx < best.distancePx) best = { position, distanceM, distancePx };
      }
    }
  }
  return best;
}

const FT_PER_M = 3.28084;

/** The snap distance in the global units: whole metres, or feet to the nearest 5. */
export function snapDistanceLabel(metres: number, system: "us" | "metric"): string {
  if (system === "metric") return `${Math.max(1, Math.round(metres))} m`;
  return `${Math.max(5, Math.round((metres * FT_PER_M) / 5) * 5).toLocaleString("en-US")} ft`;
}
