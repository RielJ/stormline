import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { FASTEST_LABEL, leadingRoute } from "@/features/recommendation/leading-route";

/**
 * What the leading Route is called, by the label precedence of the spec (Right Route
 * decision card):
 * 1. `fastest`: every Checkpoint is Unknown, so the fastest Route leads and nothing is
 *    credited to the weather.
 * 2. `no_safe_route`: every Route has No Travel miles; the least-exposed Route leads, for
 *    inspection, and no Route is called Recommended.
 * 3. `best_available`: the leading Route has some Unknown miles.
 * 4. `recommended`: otherwise.
 */
export type LeadingLabelKind = "fastest" | "no_safe_route" | "best_available" | "recommended";

export type LeadingRouteLabel = {
  kind: LeadingLabelKind;
  /** The marker text on the leading Route's tab, e.g. "Recommended". */
  text: string;
  /** The leading Route. */
  route: PlanRoute;
  /** Its index in `plan.routes`, which is its letter (0 is Route A). */
  index: number;
};

export const LEADING_LABEL_TEXT = {
  fastest: FASTEST_LABEL,
  no_safe_route: "No safe route",
  best_available: "Best available",
  recommended: "Recommended",
} as const satisfies Record<LeadingLabelKind, string>;

/**
 * The leading Route of a Trip plan and its label. The Route itself comes from 09's
 * `leadingRoute`, so the reveal, the map and this card always lead with the same Route; the
 * Ranking already put the least-exposed Route first, so the client never re-ranks.
 */
export function leadingRouteLabel(
  plan: Pick<PlanResponse, "routes" | "recommendation">,
): LeadingRouteLabel {
  const { route, index, kind: leads } = leadingRoute(plan);
  const kind: LeadingLabelKind =
    leads === "fastest"
      ? "fastest"
      : plan.routes.every((r) => r.summary.level_miles.no_travel > 0)
        ? "no_safe_route"
        : route.summary.level_miles.unknown > 0
          ? "best_available"
          : "recommended";
  return { kind, text: LEADING_LABEL_TEXT[kind], route, index };
}
