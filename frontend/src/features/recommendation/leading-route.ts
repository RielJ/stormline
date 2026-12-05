import type { PlanResponse, PlanRoute } from "@/shared/api/types";

/**
 * The Route the result surfaces lead with, and what to call it (spec: Failure and degraded
 * results):
 * - `recommended`: the Ranking's Recommended route.
 * - `fastest`: every Checkpoint is Unknown, so no forecast informed the Ranking. The fastest
 *   Route leads and is never called Recommended.
 */
export type LeadingRoute = {
  route: PlanRoute;
  /** Its index in `plan.routes`, which is its letter (0 is Route A). */
  index: number;
  kind: "recommended" | "fastest";
  label: string;
};

export const RECOMMENDED_LABEL = "Recommended route";
export const FASTEST_LABEL = "Fastest route · weather unavailable";

/** Every Checkpoint of every Route is Unknown (a plan with no Checkpoint counts too). */
export function allCheckpointsUnknown(plan: Pick<PlanResponse, "routes">): boolean {
  return plan.routes.every((route) =>
    route.checkpoints.every((checkpoint) => checkpoint.risk_level === "unknown"),
  );
}

/** The index of the Route with the shortest total time; ties keep the earlier letter. */
function fastestIndex(routes: readonly PlanRoute[]): number {
  let best = 0;
  routes.forEach((route, i) => {
    const current = routes[best];
    if (current && route.total_time_s < current.total_time_s) best = i;
  });
  return best;
}

/** The leading Route of a Trip plan. A Trip plan has at least one Route. */
export function leadingRoute(plan: Pick<PlanResponse, "routes" | "recommendation">): LeadingRoute {
  if (allCheckpointsUnknown(plan)) {
    const index = fastestIndex(plan.routes);
    const route = plan.routes[index];
    if (!route) throw new Error("A Trip plan has at least one Route");
    return { route, index, kind: "fastest", label: FASTEST_LABEL };
  }
  const index = Math.max(
    0,
    plan.routes.findIndex((r) => r.id === plan.recommendation.route_id),
  );
  const route = plan.routes[index];
  if (!route) throw new Error("A Trip plan has at least one Route");
  return { route, index, kind: "recommended", label: RECOMMENDED_LABEL };
}
