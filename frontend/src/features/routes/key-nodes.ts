import type { Checkpoint, LonLat, PlanRoute, ProfilePoint, RiskLevel } from "@/shared/api/types";

/** Where a key node sits on its Route, and when the truck gets there. */
type KeyNodePlace = {
  /** Its number on the map pin and in the Route summary card, from 1 in time order. */
  n: number;
  /** When the truck reaches it, ISO 8601 UTC. */
  etaUtc: string;
  /** Hours after the Departure time (the Slider hour the truck gets there). */
  h: number;
  /** Miles from the origin along the Route. */
  mile: number;
  /** [lon, lat] of its map pin. */
  position: LonLat;
  /** The Risk level there: for a change the new level, for a Rest stop the level outside. */
  level: RiskLevel;
};

/** A moment worth calling out on a Route: its ends, a change of Risk level or a Rest stop. */
export type KeyNode =
  | (KeyNodePlace & {
      kind: "depart" | "arrive";
      /** The origin or destination Checkpoint. */
      checkpoint: Checkpoint;
    })
  | (KeyNodePlace & {
      kind: "level_change";
      from: RiskLevel;
      to: RiskLevel;
      /** The Checkpoint after the change: its weather and Load rule explain the new level. */
      checkpoint: Checkpoint;
    })
  | (KeyNodePlace & {
      kind: "break" | "off_duty";
      /** When the Rest stop ends, ISO 8601 UTC. */
      endUtc: string;
      /** Hours after the Departure time at which it ends. */
      endH: number;
    });

/** A key node before numbering. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type KeyNodeDraft = DistributiveOmit<KeyNode, "n">;

const HOUR_MS = 3_600_000;
const EARTH_RADIUS_MI = 3958.7613;
const toRad = (deg: number) => (deg * Math.PI) / 180;

function haversineMi(a: LonLat, b: LonLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * The Route mile at each polyline vertex. Like the backend (checkpoints/sampling.py), Route
 * mile `d` sits at the share `d / distance_mi` of the polyline's great-circle length.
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

/** The polyline point at Route mile `mile`. */
function pointAtMile(coords: LonLat[], cum: number[], mile: number): LonLat {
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

/** The level of the Checkpoint nearest Route mile `mile` (the first on a tie). */
function levelAtMile(checkpoints: Checkpoint[], mile: number): RiskLevel {
  let best = checkpoints[0];
  for (const cp of checkpoints) {
    if (!best || Math.abs(cp.distance_mi - mile) < Math.abs(best.distance_mi - mile)) best = cp;
  }
  return best?.risk_level ?? "unknown";
}

const cache = new WeakMap<PlanRoute, KeyNode[]>();

/**
 * The key nodes of a Route in time order (ties by mile), numbered from 1: departure, each
 * change of Risk level, each Break and Off-duty period, and arrival. A change sits halfway
 * between the two Checkpoints that differ (Unknown counts as a level), at the later one's
 * ETA. The result is cached per Route object.
 */
export function keyNodes(route: PlanRoute): KeyNode[] {
  const cached = cache.get(route);
  if (cached) return cached;

  const cps = route.checkpoints;
  const departMs = Date.parse(cps[0]?.eta_utc ?? "");
  const hoursOf = (iso: string) => (Date.parse(iso) - departMs) / HOUR_MS;
  const cum = cumulativeMiles(route);
  const drafts: KeyNodeDraft[] = [];
  const origin = cps[0];
  const destination = cps.at(-1);
  if (!origin || !destination) return [];

  drafts.push({
    kind: "depart",
    etaUtc: origin.eta_utc,
    h: 0,
    mile: 0,
    position: route.polyline[0] ?? origin.position,
    level: origin.risk_level,
    checkpoint: origin,
  });
  drafts.push({
    kind: "arrive",
    etaUtc: route.eta_utc,
    h: hoursOf(route.eta_utc),
    mile: route.distance_mi,
    position: route.polyline.at(-1) ?? destination.position,
    level: destination.risk_level,
    checkpoint: destination,
  });

  cps.forEach((cp, k) => {
    const before = cps[k - 1];
    if (!before || before.risk_level === cp.risk_level) return;
    const mile = (before.distance_mi + cp.distance_mi) / 2;
    drafts.push({
      kind: "level_change",
      etaUtc: cp.eta_utc,
      h: hoursOf(cp.eta_utc),
      mile,
      position: pointAtMile(route.polyline, cum, mile),
      level: cp.risk_level,
      from: before.risk_level,
      to: cp.risk_level,
      checkpoint: cp,
    });
  });

  // The API gives a Rest stop no mile. The truck stands still from its start, so its mile is
  // the one reached after the driving before it: the time since departure less the Rest
  // stops already taken, read through the drive-time profile (as rest_stops/hos.py places it).
  const profile = normalProfile(route);
  let restedH = 0;
  for (const stop of route.rest_stops) {
    const h = hoursOf(stop.start_utc);
    const endH = hoursOf(stop.end_utc);
    const mile = mileAtDriveTime(profile, (h - restedH) * 3600);
    restedH += endH - h;
    drafts.push({
      kind: stop.kind,
      etaUtc: stop.start_utc,
      h,
      mile,
      position: stop.position,
      level: levelAtMile(cps, mile),
      endUtc: stop.end_utc,
      endH,
    });
  }

  const nodes = drafts
    .sort((a, b) => a.h - b.h || a.mile - b.mile)
    .map((draft, i): KeyNode => ({ ...draft, n: i + 1 }));
  cache.set(route, nodes);
  return nodes;
}

/**
 * The Checkpoint a key node opens: its own for an end or a change of Risk level, the one
 * nearest its mile for a Rest stop.
 */
export function keyNodeCheckpointIndex(route: PlanRoute, node: KeyNode): number {
  if ("checkpoint" in node) {
    const index = route.checkpoints.indexOf(node.checkpoint);
    if (index >= 0) return index;
  }
  let best = 0;
  let bestFar = Number.POSITIVE_INFINITY;
  route.checkpoints.forEach((cp, k) => {
    const far = Math.abs(cp.distance_mi - node.mile);
    if (far < bestFar) {
      best = k;
      bestFar = far;
    }
  });
  return best;
}
