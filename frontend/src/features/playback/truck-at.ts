// Pure Truck marker position. `node --test` imports this file (truck-at.test.ts): import
// values only from relative siblings with the `.ts` extension; `@/` only for types.
import type { LonLat, PlanRoute, ProfilePoint, RestStop, RiskLevel } from "@/shared/api/types";

type TruckPlace = {
  /** Route miles from the origin. */
  mile: number;
  lngLat: LonLat;
};

/** Where the truck is at a Slider hour, and what it is doing. */
export type TruckState =
  | (TruckPlace & { kind: "driving" })
  | (TruckPlace & {
      kind: RestStop["kind"];
      /** The Slider hour (fractional) at which the Rest stop ends. */
      until: number;
    })
  | (TruckPlace & { kind: "arrived" });

/** A Rest stop in Slider hours and Route miles. */
export type RestSpan = {
  kind: RestStop["kind"];
  startH: number;
  endH: number;
  mile: number;
};

const EARTH_RADIUS_MI = 3958.7613;
const toRad = (deg: number) => (deg * Math.PI) / 180;

function haversineMi(a: LonLat, b: LonLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A Route prepared for repeated lookups (every animation frame). */
type Track = {
  coords: LonLat[];
  /** Route miles at each polyline vertex. */
  cum: number[];
  profile: ProfilePoint[];
  /** Seconds of driving from the origin to the destination. */
  driveS: number;
  restSpans: RestSpan[];
};

const tracks = new WeakMap<PlanRoute, Track>();

/**
 * The Route mile at each polyline vertex. Like the backend (checkpoints/sampling.py), Route
 * mile `d` sits at the share `d / distance_mi` of the polyline's great-circle length, so the
 * truck passes exactly over Checkpoints and Rest stops.
 */
function cumulativeMiles(route: PlanRoute): number[] {
  const { polyline } = route;
  const cum = [0];
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1];
    const b = polyline[i];
    cum.push((cum[i - 1] ?? 0) + (a && b ? haversineMi(a, b) : 0));
  }
  const length = cum.at(-1) ?? 0;
  const scale = length > 0 ? route.distance_mi / length : 0;
  return cum.map((mi) => mi * scale);
}

const HOUR_MS = 3_600_000;

/** The Departure time: the origin Checkpoint's ETA. */
function departureMs(route: PlanRoute): number {
  const origin = route.checkpoints[0];
  return origin ? Date.parse(origin.eta_utc) : 0;
}

/**
 * Each Rest stop in Slider hours, with the mile it stands at. Its mile inverts the profile at
 * the driving time before it (time since departure less the rest already taken), as the
 * backend places it (rest_stops/hos.py).
 */
function restSpansOf(route: PlanRoute, profile: ProfilePoint[]): RestSpan[] {
  const depart = departureMs(route);
  let restedH = 0;
  return route.rest_stops.map((stop) => {
    const startH = (Date.parse(stop.start_utc) - depart) / HOUR_MS;
    const endH = (Date.parse(stop.end_utc) - depart) / HOUR_MS;
    const mile = mileAtDriveTime(profile, (startH - restedH) * 3600);
    restedH += endH - startH;
    return { kind: stop.kind, startH, endH, mile };
  });
}

/**
 * The Route's distance-to-drive-time profile from (0, 0), as the backend reads it
 * (checkpoints/drive_time.py): a straight line over its totals when it has none.
 */
function normalProfile(route: PlanRoute): ProfilePoint[] {
  const origin = { distance_mi: 0, drive_time_s: 0 };
  const [first] = route.profile;
  if (!first) return [origin, { distance_mi: route.distance_mi, drive_time_s: route.drive_time_s }];
  return first.distance_mi > 0 ? [origin, ...route.profile] : route.profile;
}

function trackOf(route: PlanRoute): Track {
  let track = tracks.get(route);
  if (!track) {
    const profile = normalProfile(route);
    track = {
      coords: route.polyline,
      cum: cumulativeMiles(route),
      profile,
      driveS: profile.at(-1)?.drive_time_s ?? 0,
      restSpans: restSpansOf(route, profile),
    };
    tracks.set(route, track);
  }
  return track;
}

/** The polyline point at Route mile `mile` (`cum` holds the mile of each vertex). */
export function pointAtMile(coords: LonLat[], cum: number[], mile: number): LonLat {
  const first = coords[0] ?? [0, 0];
  const n = cum.length - 1;
  if (mile <= 0 || n <= 0) return first;
  const last = coords[n] ?? first;
  if (mile >= (cum[n] ?? 0)) return last;
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((cum[mid] ?? 0) <= mile) lo = mid;
    else hi = mid;
  }
  const a = coords[lo] ?? first;
  const b = coords[hi] ?? last;
  const start = cum[lo] ?? 0;
  const t = (mile - start) / ((cum[hi] ?? start) - start || 1);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** The Route mile reached after `driveS` seconds of driving (inverts the profile). */
function mileAtDriveTime(profile: ProfilePoint[], driveS: number): number {
  for (let i = 1; i < profile.length; i++) {
    const before = profile[i - 1];
    const after = profile[i];
    if (!before || !after || driveS > after.drive_time_s) continue;
    const span = after.drive_time_s - before.drive_time_s;
    const share = span > 0 ? (driveS - before.drive_time_s) / span : 1;
    return before.distance_mi + share * (after.distance_mi - before.distance_mi);
  }
  return profile.at(-1)?.distance_mi ?? 0;
}

/** Seconds of driving from the origin to Route mile `mile` (the profile, read forward). */
function driveTimeAtMile(profile: ProfilePoint[], mile: number): number {
  for (let i = 1; i < profile.length; i++) {
    const before = profile[i - 1];
    const after = profile[i];
    if (!before || !after || mile > after.distance_mi) continue;
    const span = after.distance_mi - before.distance_mi;
    const share = span > 0 ? Math.max(0, mile - before.distance_mi) / span : 1;
    return before.drive_time_s + share * (after.drive_time_s - before.drive_time_s);
  }
  return profile.at(-1)?.drive_time_s ?? 0;
}

/** The Rest stops of `route` in Slider hours, with the mile each stands at, in order. */
export function restSpans(route: PlanRoute): RestSpan[] {
  return trackOf(route).restSpans;
}

/**
 * The Slider hour at which the truck reaches Route mile `mile`: its ETA there, counting the
 * driving before it and every Rest stop before it. At a Rest stop's mile it is the Rest
 * stop's start, as for Checkpoint ETAs (rest_stops/hos.py `rest_offset_before`).
 */
export function hourAtMile(route: PlanRoute, mile: number): number {
  const track = trackOf(route);
  let restedH = 0;
  for (const span of track.restSpans) {
    if (span.mile >= mile) break;
    restedH += span.endH - span.startH;
  }
  return driveTimeAtMile(track.profile, mile) / 3600 + restedH;
}

/** Hours from the Departure time to arrival: driving plus Rest stops. */
export function tripHours(route: PlanRoute): number {
  return route.total_time_s / 3600;
}

/**
 * The Route's polyline timed for a deck.gl TripsLayer: each vertex at the Slider hour the
 * truck passes it, plus each Rest stop's point at its start and at its end hour.
 */
export function tripPath(route: PlanRoute): { path: LonLat[]; timestamps: number[] } {
  const track = trackOf(route);
  const path: LonLat[] = [];
  const timestamps: number[] = [];
  const spans = track.restSpans;
  let next = 0;
  track.coords.forEach((point, i) => {
    const mile = track.cum[i] ?? 0;
    for (let span = spans[next]; span && span.mile < mile; span = spans[++next]) {
      const at = pointAtMile(track.coords, track.cum, span.mile);
      path.push(at, at);
      timestamps.push(span.startH, span.endH);
    }
    path.push(point);
    timestamps.push(hourAtMile(route, mile));
  });
  return { path, timestamps };
}

/** Compass bearing from `a` to `b` in degrees, clockwise from north (flat-earth, short hops). */
function bearing(a: LonLat, b: LonLat): number {
  const k = Math.cos(toRad(a[1]));
  return (Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI;
}

/** Miles ahead of the truck that set its heading, so it turns with the road, not each kink. */
const HEADING_LOOKAHEAD_MI = 4;

/**
 * The road's heading at Route mile `mile`, clockwise from north: towards the point 4 miles
 * ahead. Near the destination it keeps the last 4 miles' heading.
 */
export function headingAt(route: PlanRoute, mile: number): number {
  const track = trackOf(route);
  const end = route.distance_mi;
  const from = Math.max(0, Math.min(mile, end - HEADING_LOOKAHEAD_MI));
  const to = Math.min(end, from + HEADING_LOOKAHEAD_MI);
  return bearing(
    pointAtMile(track.coords, track.cum, from),
    pointAtMile(track.coords, track.cum, to),
  );
}

/** The polyline between Route miles `a` and `b` (a < b). */
function slice(track: Track, a: number, b: number): LonLat[] {
  const pts = [pointAtMile(track.coords, track.cum, a)];
  track.coords.forEach((point, i) => {
    const mile = track.cum[i] ?? 0;
    if (mile > a && mile < b) pts.push(point);
  });
  pts.push(pointAtMile(track.coords, track.cum, b));
  return pts;
}

/** A piece of the road already driven, in its Checkpoint's Risk level. */
export type TrailPiece = { path: LonLat[]; level: RiskLevel };

/** The road from the origin to Route mile `mile`, cut at each Checkpoint segment. */
export function drivenTrail(route: PlanRoute, mile: number): TrailPiece[] {
  const track = trackOf(route);
  const cps = route.checkpoints;
  const pieces: TrailPiece[] = [];
  cps.forEach((cp, k) => {
    const prev = cps[k - 1];
    const next = cps[k + 1];
    const a = prev ? (prev.distance_mi + cp.distance_mi) / 2 : 0;
    const b = next ? (cp.distance_mi + next.distance_mi) / 2 : route.distance_mi;
    const e = Math.min(b, mile);
    if (e > a) pieces.push({ path: slice(track, a, e), level: cp.risk_level });
  });
  return pieces;
}

/** Where the truck is on `route` at Slider hour `hour` (hours after the Departure time). */
export function truckAt(route: PlanRoute, hour: number): TruckState {
  const track = trackOf(route);
  const at = (mile: number) => pointAtMile(track.coords, track.cum, mile);
  let restedH = 0;
  for (const span of track.restSpans) {
    if (hour < span.startH) break;
    if (hour < span.endH) {
      return { kind: span.kind, mile: span.mile, lngLat: at(span.mile), until: span.endH };
    }
    restedH += span.endH - span.startH;
  }
  const driveS = Math.max(0, (hour - restedH) * 3600);
  if (driveS >= track.driveS) {
    return { kind: "arrived", mile: route.distance_mi, lngLat: at(route.distance_mi) };
  }
  const mile = mileAtDriveTime(track.profile, driveS);
  return { kind: "driving", mile, lngLat: at(mile) };
}
