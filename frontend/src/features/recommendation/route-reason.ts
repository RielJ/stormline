import type { PlanResponse, PlanRoute, Recommendation } from "@/shared/api/types";
import { leadingRouteLabel, type LeadingLabelKind } from "@/features/recommendation/route-label";
import { formatHours } from "@/features/playback/playback-format";
import { routeLabel } from "@/features/routes/route-format";
import { toDistance, type UnitSystem } from "@/shared/units/format";

type DecidingTier = NonNullable<Recommendation["deciding_tier"]>;

/** The Ranking keys in the order the backend compares them (ranking/ranking.py `TIERS`). */
const TIERS = [
  "no_travel_mi",
  "severe_mi",
  "high_mi",
  "avg_risk",
  "total_time",
] as const satisfies readonly DecidingTier[];

type MilesTier = "no_travel_mi" | "severe_mi" | "high_mi";

const MILES_TIER = {
  no_travel_mi: { level: "no_travel", label: "No Travel" },
  severe_mi: { level: "severe", label: "Severe" },
  high_mi: { level: "high", label: "High" },
} as const satisfies Record<MilesTier, { level: string; label: string }>;

/** How an alternative's reason starts, by what the leading Route is called. */
const ALTERNATIVE_HEAD = {
  recommended: "Not recommended",
  best_available: "Not the best available",
  no_safe_route: "More exposed",
  fastest: "Not the fastest",
} as const satisfies Record<LeadingLabelKind, string>;

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const tenths = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** "0", "4.2", "42", "1,043": whole from 10 up, so a gap under 10 still reads as a gap. */
function amount(mi: number, system: UnitSystem): string {
  const value = toDistance(mi, system);
  if (value === 0) return "0";
  return value < 10 ? tenths.format(value) : whole.format(value);
}

function unitWord(system: UnitSystem): string {
  return system === "metric" ? "km" : "miles";
}

/** "18 minutes", "1 minute", "1 h", "2 h 5 min". */
function span(seconds: number): string {
  const minutes = Math.round(Math.abs(seconds) / 60);
  if (minutes >= 60) return formatHours(minutes / 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/** "Arrives 18 minutes later." for a Route `deltaS` seconds slower than the other. */
function arrives(deltaS: number): string {
  if (Math.round(Math.abs(deltaS) / 60) === 0) return "Arrives at the same time.";
  return `Arrives ${span(deltaS)} ${deltaS > 0 ? "later" : "earlier"}.`;
}

/** The value the Ranking compares for `tier`; a Route without known miles is worst. */
function key(route: PlanRoute, tier: DecidingTier): number {
  switch (tier) {
    case "no_travel_mi":
    case "severe_mi":
    case "high_mi":
      return route.summary.level_miles[MILES_TIER[tier].level];
    case "avg_risk":
      return route.summary.avg_risk ?? Number.POSITIVE_INFINITY;
    case "total_time":
      return route.total_time_s;
    default: {
      const _exhaustive: never = tier;
      return _exhaustive;
    }
  }
}

/**
 * The first Ranking key on which two Routes differ, null when they tie on every key. It
 * explains the order the API returned and never reorders Routes.
 */
function pairTier(a: PlanRoute, b: PlanRoute): DecidingTier | null {
  return TIERS.find((tier) => key(a, tier) !== key(b, tier)) ?? null;
}

/** The whole-percent share of a Route's miles with no forecast. */
function unknownShare(route: PlanRoute): number {
  const miles = Object.values(route.summary.level_miles).reduce((sum, mi) => sum + mi, 0);
  return miles > 0 ? Math.round((route.summary.level_miles.unknown / miles) * 100) : 100;
}

type Compared = {
  /** The Route the reason is about. */
  route: PlanRoute;
  /** The Route it is compared with, and that Route's letter. */
  other: PlanRoute;
  otherLabel: string;
  tier: DecidingTier | null;
  system: UnitSystem;
};

/** "0 Severe miles, 42 fewer than Route B. Arrives 18 minutes later." for a better Route. */
function better({ route, other, otherLabel, tier, system }: Compared): string {
  const delta = route.total_time_s - other.total_time_s;
  switch (tier) {
    case null:
      return other.summary.eligible || !route.summary.eligible
        ? `ties ${otherLabel} on every ranking key. ${arrives(delta)}`
        : `${otherLabel} has ${unknownShare(other)}% of its miles without a forecast, too many to rank. ${arrives(delta)}`;
    case "total_time":
      return `same risk as ${otherLabel}, and arrives ${span(delta)} earlier.`;
    case "avg_risk":
      return `Average risk ${key(route, tier).toFixed(2)} of 4, ${(key(other, tier) - key(route, tier)).toFixed(2)} lower than ${otherLabel}. ${arrives(delta)}`;
    default:
      return `${amount(key(route, tier), system)} ${MILES_TIER[tier].label} ${unitWord(system)}, ${amount(key(other, tier) - key(route, tier), system)} fewer than ${otherLabel}. ${arrives(delta)}`;
  }
}

/** "42 Severe miles, 42 more than Route A. Arrives 18 minutes earlier." for a worse Route. */
function worse({ route, other, otherLabel, tier, system }: Compared): string {
  const delta = route.total_time_s - other.total_time_s;
  if (other.summary.eligible && !route.summary.eligible) {
    return `${unknownShare(route)}% of its miles have no forecast, too many to rank. ${arrives(delta)}`;
  }
  switch (tier) {
    case null:
      return `ties ${otherLabel} on every ranking key, and the Ranking keeps ${otherLabel} first. ${arrives(delta)}`;
    case "total_time":
      return `same risk as ${otherLabel}, but arrives ${span(delta)} later.`;
    case "avg_risk": {
      const mine = route.summary.avg_risk;
      const theirs = key(other, tier);
      return mine === null
        ? `no Average risk without known miles, against ${theirs.toFixed(2)} for ${otherLabel}. ${arrives(delta)}`
        : `Average risk ${mine.toFixed(2)} of 4, ${(mine - theirs).toFixed(2)} higher than ${otherLabel}. ${arrives(delta)}`;
    }
    default:
      return `${amount(key(route, tier), system)} ${MILES_TIER[tier].label} ${unitWord(system)}, ${amount(key(route, tier) - key(other, tier), system)} more than ${otherLabel}. ${arrives(delta)}`;
  }
}

type RouteReasonInput = {
  plan: Pick<PlanResponse, "routes" | "recommendation">;
  /** The selected Route. */
  routeId: string;
  /** Distances read in this Unit system. */
  system: UnitSystem;
};

/**
 * The comparative reason at the top of a Route's panel (spec: Right Route decision card). It
 * names the deciding Risk level and the time tradeoff:
 * - the leading Route against the runner-up, using `recommendation.deciding_tier`:
 *   "Recommended: 0 Severe miles, 42 fewer than Route B. Arrives 18 minutes later."
 * - any other Route against the leading Route, saying why it is not the leading Route:
 *   "Not recommended: 42 Severe miles, 42 more than Route A. Arrives 18 minutes earlier."
 * With every Checkpoint Unknown it compares time only and never credits the weather.
 */
export function routeReason({ plan, routeId, system }: RouteReasonInput): string {
  const leading = leadingRouteLabel(plan);
  const index = plan.routes.findIndex((r) => r.id === routeId);
  const route = plan.routes[index];
  if (!route) throw new Error(`The plan has no Route ${routeId}`);

  if (route.id === leading.route.id) {
    const otherIndex = plan.routes.findIndex((r) => r.id !== route.id);
    const other = plan.routes[otherIndex];
    if (!other) return `${leading.text}: the only Route found for this Trip.`;
    const otherLabel = routeLabel(otherIndex);
    if (leading.kind === "fastest") {
      const delta = other.total_time_s - route.total_time_s;
      return Math.round(delta / 60) === 0
        ? `${leading.text}: arrives at the same time as ${otherLabel}.`
        : `${leading.text}: arrives ${span(delta)} earlier than ${otherLabel}.`;
    }
    // The API lists Routes best first, so `deciding_tier` compares Route A with Route B.
    const tier =
      index === 0 && otherIndex === 1 ? plan.recommendation.deciding_tier : pairTier(route, other);
    return `${leading.text}: ${better({ route, other, otherLabel, tier, system })}`;
  }

  const head = ALTERNATIVE_HEAD[leading.kind];
  const other = leading.route;
  const otherLabel = routeLabel(leading.index);
  if (leading.kind === "fastest") {
    const delta = route.total_time_s - other.total_time_s;
    return Math.round(delta / 60) === 0
      ? `${head}: arrives at the same time as ${otherLabel}, which comes first.`
      : `${head}: arrives ${span(delta)} later than ${otherLabel}.`;
  }
  return `${head}: ${worse({ route, other, otherLabel, tier: pairTier(other, route), system })}`;
}
