// Pure: where on screen a micro-trip may spawn. Works in screen pixels; the map projects in
// and out. Recomputed when the camera settles or the visible Routes change, never per frame.
import type { LonLat, PlanResponse } from "@/shared/api/types";
import { truckAt } from "@/features/playback/truck-at";

export type Px = { x: number; y: number };

/** Keep a spawn's marker and fragment this far from anything the Trip plan draws. */
export const CLEARANCE_PX = 48;

export type ObstacleKind = "route" | "checkpoint" | "rest-stop" | "truck" | "endpoint";

export type Obstacle<P = Px> =
  | { kind: "route"; line: readonly P[] }
  | { kind: Exclude<ObstacleKind, "route">; at: P };

/** What a shown Trip plan draws on the map, in [lon, lat]. */
export function planObstacles(plan: PlanResponse, hour: number): Obstacle<LonLat>[] {
  return plan.routes.flatMap((route): Obstacle<LonLat>[] => {
    const first = route.polyline[0];
    const last = route.polyline[route.polyline.length - 1];
    return [
      { kind: "route", line: route.polyline },
      ...route.checkpoints.map((cp) => ({ kind: "checkpoint" as const, at: cp.position })),
      ...route.rest_stops.map((stop) => ({ kind: "rest-stop" as const, at: stop.position })),
      ...(route.polyline.length > 0
        ? [{ kind: "truck" as const, at: truckAt(route, hour).lngLat }]
        : []),
      ...(first ? [{ kind: "endpoint" as const, at: first }] : []),
      ...(last ? [{ kind: "endpoint" as const, at: last }] : []),
    ];
  });
}

/** Projects every obstacle's points with `project`. */
export function projectObstacles<P>(
  obstacles: readonly Obstacle<P>[],
  project: (p: P) => Px,
): Obstacle[] {
  return obstacles.map((o) =>
    o.kind === "route" ? { kind: "route", line: o.line.map(project) } : { ...o, at: project(o.at) },
  );
}

type Seg = { a: Px; b: Px };
/** The box queries fall in, in screen pixels. */
type Area = { x0: number; y0: number; x1: number; y1: number };

function areaOf(points: readonly Px[], grow: number): Area {
  let area = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    area = {
      x0: Math.min(area.x0, p.x - grow),
      y0: Math.min(area.y0, p.y - grow),
      x1: Math.max(area.x1, p.x + grow),
      y1: Math.max(area.y1, p.y + grow),
    };
  }
  return area;
}

function distanceToSegment(p: Px, { a, b }: Seg): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Obstacles bucketed into square cells of the clearance, so a query looks at one cell only:
 * a piece is filed in every cell its bounding box, grown by the clearance, touches.
 */
function obstacleIndex(obstacles: readonly Obstacle[], reachPx: number, area: Area) {
  const cells = new Map<string, Seg[]>();
  const cellOf = (v: number) => Math.floor(v / reachPx);
  // Only cells inside the queried area: a long Route leg off screen files nothing extra.
  const file = (seg: Seg) => {
    const x0 = cellOf(Math.max(area.x0, Math.min(seg.a.x, seg.b.x) - reachPx));
    const x1 = cellOf(Math.min(area.x1, Math.max(seg.a.x, seg.b.x) + reachPx));
    const y0 = cellOf(Math.max(area.y0, Math.min(seg.a.y, seg.b.y) - reachPx));
    const y1 = cellOf(Math.min(area.y1, Math.max(seg.a.y, seg.b.y) + reachPx));
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const key = `${x},${y}`;
        const list = cells.get(key);
        if (list) list.push(seg);
        else cells.set(key, [seg]);
      }
  };
  for (const o of obstacles) {
    if (o.kind === "route") {
      if (o.line.length === 1 && o.line[0]) file({ a: o.line[0], b: o.line[0] });
      for (let i = 1; i < o.line.length; i++) file({ a: o.line[i - 1]!, b: o.line[i]! });
    } else {
      file({ a: o.at, b: o.at });
    }
  }
  /** True when an obstacle is closer than `reachPx` to `p`. */
  return (p: Px) =>
    (cells.get(`${cellOf(p.x)},${cellOf(p.y)}`) ?? []).some(
      (seg) => distanceToSegment(p, seg) < reachPx,
    );
}

/** `line` resampled so no two neighbours are more than `stepPx` apart. */
function resample(line: readonly Px[], stepPx: number): Px[] {
  const out: Px[] = [];
  for (let i = 0; i < line.length; i++) {
    const b = line[i]!;
    const a = line[i - 1];
    if (a) {
      const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / stepPx);
      for (let k = 1; k < n; k++) {
        out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
      }
    }
    out.push(b);
  }
  return out;
}

function lengthOf(line: readonly Px[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    total += Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.y - line[i - 1]!.y);
  }
  return total;
}

export type Viewport = { width: number; height: number };

/**
 * The runs of `roads` (screen pixels) a micro-trip may drive on: inside the viewport (less
 * `marginPx`), at least `clearancePx` from every obstacle and at least `minLengthPx` long.
 * Empty when no road is clear, so no micro-trip shows.
 */
export function safeRuns({
  roads,
  obstacles,
  viewport,
  marginPx = 16,
  clearancePx = CLEARANCE_PX,
  minLengthPx,
  stepPx = 6,
}: {
  roads: readonly (readonly Px[])[];
  obstacles: readonly Obstacle[];
  viewport: Viewport;
  marginPx?: number;
  clearancePx?: number;
  minLengthPx: number;
  stepPx?: number;
}): Px[][] {
  // A sample stands for the half step either side of it, so it needs that much more room.
  const blocked = obstacleIndex(obstacles, clearancePx + stepPx / 2, {
    x0: 0,
    y0: 0,
    x1: viewport.width,
    y1: viewport.height,
  });
  const inside = (p: Px) =>
    p.x >= marginPx &&
    p.y >= marginPx &&
    p.x <= viewport.width - marginPx &&
    p.y <= viewport.height - marginPx;

  const runs: Px[][] = [];
  for (const road of roads) {
    let run: Px[] = [];
    const close = () => {
      if (run.length > 1 && lengthOf(run) >= minLengthPx) runs.push(run);
      run = [];
    };
    for (const p of resample(road, stepPx)) {
      if (inside(p) && !blocked(p)) run.push(p);
      else close();
    }
    close();
  }
  return runs;
}

/** True when every point of `stretch` (resampled) is `clearancePx` from every obstacle. */
export function stretchIsClear({
  stretch,
  obstacles,
  clearancePx = CLEARANCE_PX,
  stepPx = 6,
}: {
  stretch: readonly Px[];
  obstacles: readonly Obstacle[];
  clearancePx?: number;
  stepPx?: number;
}): boolean {
  const points = resample(stretch, stepPx);
  const reach = clearancePx + stepPx / 2;
  const blocked = obstacleIndex(obstacles, reach, areaOf(points, reach));
  return points.every((p) => !blocked(p));
}
