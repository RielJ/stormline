import type { StepFrame } from "@/shared/motion/sequence";
import type { Checkpoint, LonLat, PlanResponse, PlanRoute, RiskLevel } from "@/shared/api/types";
import { staggeredProgress } from "@/features/routes/accessor-tween";

/** A Trip plan has at most this many Routes; the reveal sequence draws each in turn. */
export const MAX_ROUTES = 3;

/**
 * What the map shows at one moment of the reveal (spec: Reveal). The layers read it; the
 * Trip plan's layer `data` never changes with it.
 */
export type RevealFrame = {
  /** Each Route's drawn share, 0 to 1, by Route letter (index 0 is Route A). */
  routes: readonly number[];
  /** How far along each Route its Checkpoints have appeared, 0 (none) to 1 (all). */
  checkpoints: number;
  /** Known Checkpoints' cross-fade from Unknown to their Risk colours, 0 to 1. */
  risk: number;
  /** The leading Route's restyle from the neutral style to its own, 0 to 1. */
  leading: number;
  /**
   * The closing fade, 0 to 1: ordinary Checkpoints on every Route fade out together, leaving
   * the selected Route's key nodes (spec: Map presentation, "hidden at first").
   */
  settle: number;
};

export const START_FRAME: RevealFrame = {
  routes: Array.from({ length: MAX_ROUTES }, () => 0),
  checkpoints: 0,
  risk: 0,
  leading: 0,
  settle: 0,
};

/** The Trip plan fully on screen: after the reveal, after a skip, and with no reveal at all. */
export const FINAL_FRAME: RevealFrame = {
  routes: Array.from({ length: MAX_ROUTES }, () => 1),
  checkpoints: 1,
  risk: 1,
  leading: 1,
  settle: 1,
};

/** The reveal sequence's target that draws the Route with this letter index. */
export function routeTarget(letterIndex: number): string {
  return `route-${letterIndex}`;
}

function progressOf(frame: readonly StepFrame[], target: string): number {
  return frame.find((step) => step.target === target)?.progress ?? 1;
}

/** The map's reveal frame from the reveal sequence's frame. */
export function revealFrameOf(frame: readonly StepFrame[]): RevealFrame {
  return {
    routes: Array.from({ length: MAX_ROUTES }, (_, i) => progressOf(frame, routeTarget(i))),
    checkpoints: progressOf(frame, "checkpoints"),
    risk: progressOf(frame, "risk"),
    leading: progressOf(frame, "leading"),
    settle: progressOf(frame, "settle"),
  };
}

/** Two frames that draw the same picture (the sequence repeats a frame while nothing moves). */
export function sameRevealFrame(a: RevealFrame, b: RevealFrame): boolean {
  return (
    a.checkpoints === b.checkpoints &&
    a.risk === b.risk &&
    a.leading === b.leading &&
    a.settle === b.settle &&
    a.routes.every((share, i) => share === b.routes[i])
  );
}

/** The Route ids in the order they draw: Route letter order (A, B, C). */
export function routeDrawOrder(plan: Pick<PlanResponse, "routes">): string[] {
  return plan.routes.map((route) => route.id);
}

/** One Checkpoint and where along its Route it sits, 0 at the origin to 1 at the destination. */
export type CheckpointReveal = { routeId: string; index: number; at: number };

/** Where a Checkpoint sits along its Route: 0 at the origin, 1 at the destination. */
export function checkpointShare(
  route: Pick<PlanRoute, "distance_mi">,
  checkpoint: Pick<Checkpoint, "distance_mi">,
): number {
  if (route.distance_mi <= 0) return 0;
  return Math.min(1, Math.max(0, checkpoint.distance_mi / route.distance_mi));
}

/**
 * Every Checkpoint in the order it appears: drive order, by its share of its Route's
 * distance, so each Route's Checkpoints appear from origin to destination together.
 */
export function checkpointRevealOrder(plan: Pick<PlanResponse, "routes">): CheckpointReveal[] {
  return plan.routes
    .flatMap((route) =>
      route.checkpoints.map((checkpoint, index) => ({
        routeId: route.id,
        index,
        at: checkpointShare(route, checkpoint),
      })),
    )
    .toSorted((a, b) => a.at - b.at);
}

/**
 * How far a Checkpoint at `at` along its Route has appeared in `frame`, 0 (not on the map) to
 * 1 (fully shown). Checkpoints start in drive order and each takes `span` of the step.
 */
export function checkpointAppear({
  at,
  frame,
  span,
}: {
  at: number;
  frame: Pick<RevealFrame, "checkpoints">;
  span: number;
}): number {
  return staggeredProgress({ progress: frame.checkpoints, share: at, span });
}

/**
 * How far a Checkpoint has cross-faded from the Unknown colour to its own Risk colour in
 * `frame`. An Unknown Checkpoint stays at 0: Unknown is never drawn as another level.
 */
export function riskShare(level: RiskLevel, frame: Pick<RevealFrame, "risk">): number {
  return level === "unknown" ? 0 : frame.risk;
}

/**
 * Each vertex's share of the Route's length (0 at the origin, 1 at the destination): the
 * Route draw's TripsLayer timestamps, so `currentTime` is the drawn share.
 */
export function drawTimestamps(path: readonly LonLat[]): number[] {
  const lengths = [0];
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    const [x0, y0] = path[i - 1] ?? [0, 0];
    const [x1, y1] = path[i] ?? [0, 0];
    // Degrees scaled by latitude are close enough for a draw's pacing.
    const dx = (x1 - x0) * Math.cos((((y0 + y1) / 2) * Math.PI) / 180);
    total += Math.hypot(dx, y1 - y0);
    lengths.push(total);
  }
  return lengths.map((length) => (total > 0 ? length / total : 0));
}
