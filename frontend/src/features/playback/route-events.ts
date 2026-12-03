// Pure helpers for what lies along a Route during playback. `node --test` imports this file
// (route-events.test.ts): import values only from relative siblings with the `.ts`
// extension; `@/` only for types.
import type { Checkpoint, PlanRoute, RiskLevel } from "@/shared/api/types";

import { hourAtMile, restSpans, tripHours } from "./truck-at.ts";

type EventPlace = {
  /** Slider hour at which the truck gets there. */
  h: number;
  /** Route miles from the origin. */
  mile: number;
};

/** A moment of a drive: departure, a Risk level change, a Rest stop, arrival. */
export type RouteEvent =
  | (EventPlace & { kind: "depart" | "arrive" })
  | (EventPlace & { kind: "change"; from: RiskLevel; to: RiskLevel })
  | (EventPlace & { kind: "break" | "off_duty"; /** Slider hour it ends. */ end: number });

/**
 * The Checkpoint whose segment holds Route mile `mile`: from halfway back to the previous
 * Checkpoint to halfway on to the next. A boundary belongs to the Checkpoint ahead. The
 * app has weather only at Checkpoints, so this is the weather at the truck.
 */
export function checkpointAtMile(route: PlanRoute, mile: number): Checkpoint {
  const cps = route.checkpoints;
  let lo = 0;
  let hi = cps.length - 1;
  // The last Checkpoint whose segment starts at or before `mile`.
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const start = ((cps[mid - 1]?.distance_mi ?? 0) + (cps[mid]?.distance_mi ?? 0)) / 2;
    if (start <= mile) lo = mid;
    else hi = mid - 1;
  }
  const found = cps[lo];
  if (!found) throw new Error(`Route ${route.id} has no Checkpoints`);
  return found;
}

/**
 * The events of a drive along `route` in time order (ties by mile). A Risk level change
 * sits halfway between the two Checkpoints that differ, at the hour the truck gets there.
 */
export function routeEvents(route: PlanRoute): RouteEvent[] {
  const events: RouteEvent[] = [{ kind: "depart", h: 0, mile: 0 }];
  route.checkpoints.forEach((cp, k) => {
    const before = route.checkpoints[k - 1];
    if (!before || before.risk_level === cp.risk_level) return;
    const mile = (before.distance_mi + cp.distance_mi) / 2;
    events.push({
      kind: "change",
      h: hourAtMile(route, mile),
      mile,
      from: before.risk_level,
      to: cp.risk_level,
    });
  });
  for (const span of restSpans(route)) {
    events.push({ kind: span.kind, h: span.startH, mile: span.mile, end: span.endH });
  }
  events.push({ kind: "arrive", h: tripHours(route), mile: route.distance_mi });
  return events.sort((a, b) => a.h - b.h || a.mile - b.mile);
}

/** The first event after Slider hour `h` that is not behind the truck at `mile`. */
export function nextEvent(events: RouteEvent[], h: number, mile: number): RouteEvent | undefined {
  return events.find((e) => e.kind !== "depart" && e.h > h + 1e-6 && e.mile >= mile - 0.01);
}
