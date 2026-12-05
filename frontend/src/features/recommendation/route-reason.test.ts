import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { PlanResponse, Recommendation, RiskLevel, RouteSummary } from "@/shared/api/types";
import { routeReason } from "./route-reason.ts";

type LevelMiles = RouteSummary["level_miles"];

const NO_MILES: LevelMiles = {
  low: 0,
  moderate: 0,
  high: 0,
  severe: 0,
  no_travel: 0,
  unknown: 0,
};

type RouteSpec = {
  id: string;
  minutes: number;
  miles: Partial<LevelMiles>;
  avg?: number | null;
  eligible?: boolean;
  levels?: RiskLevel[];
};

function route({ id, minutes, miles, avg = 0.5, eligible = true, levels = ["low"] }: RouteSpec) {
  return {
    id,
    total_time_s: minutes * 60,
    checkpoints: levels.map((risk_level) => ({ risk_level })),
    summary: { level_miles: { ...NO_MILES, ...miles }, avg_risk: avg, eligible },
  };
}

/** Only the fields the reason reads; the API lists Routes best first. */
function plan(
  routes: RouteSpec[],
  deciding_tier: Recommendation["deciding_tier"],
  recommended = routes[0]?.id ?? "",
): PlanResponse {
  return {
    routes: routes.map(route),
    recommendation: { route_id: recommended, deciding_tier, why: [], all_no_travel: false },
  } as unknown as PlanResponse;
}

const SEVERE = plan(
  [
    { id: "r1", minutes: 16 * 60 + 18, miles: { low: 900, severe: 0 } },
    { id: "r0", minutes: 16 * 60, miles: { low: 858, severe: 42 } },
    { id: "r2", minutes: 17 * 60, miles: { low: 800, severe: 60, high: 40 } },
  ],
  "severe_mi",
);

describe("routeReason for the leading Route", () => {
  test("names the deciding Risk level against the runner-up and the time tradeoff", () => {
    assert.equal(
      routeReason({ plan: SEVERE, routeId: "r1", system: "us" }),
      "Recommended: 0 Severe miles, 42 fewer than Route B. Arrives 18 minutes later.",
    );
  });

  test("reads distances in the Unit system", () => {
    assert.equal(
      routeReason({ plan: SEVERE, routeId: "r1", system: "metric" }),
      "Recommended: 0 Severe km, 68 fewer than Route B. Arrives 18 minutes later.",
    );
  });

  test("uses the leading label: No safe route with No Travel miles everywhere", () => {
    const p = plan(
      [
        { id: "a", minutes: 600, miles: { no_travel: 20.4 } },
        { id: "b", minutes: 540, miles: { no_travel: 25 } },
      ],
      "no_travel_mi",
    );
    assert.equal(
      routeReason({ plan: p, routeId: "a", system: "us" }),
      "No safe route: 20 No Travel miles, 4.6 fewer than Route B. Arrives 1 h later.",
    );
  });

  test("Average risk and total time as the deciding tier", () => {
    const avg = plan(
      [
        { id: "a", minutes: 600, miles: { low: 10 }, avg: 0.42 },
        { id: "b", minutes: 590, miles: { low: 10 }, avg: 0.6 },
      ],
      "avg_risk",
    );
    assert.equal(
      routeReason({ plan: avg, routeId: "a", system: "us" }),
      "Recommended: Average risk 0.42 of 4, 0.18 lower than Route B. Arrives 10 minutes later.",
    );
    const time = plan(
      [
        { id: "a", minutes: 600, miles: { low: 10 } },
        { id: "b", minutes: 625, miles: { low: 10 } },
      ],
      "total_time",
    );
    assert.equal(
      routeReason({ plan: time, routeId: "a", system: "us" }),
      "Recommended: same risk as Route B, and arrives 25 minutes earlier.",
    );
  });

  test("a runner-up with too many Unknown miles", () => {
    const p = plan(
      [
        { id: "a", minutes: 600, miles: { low: 90, unknown: 1 } },
        { id: "b", minutes: 600, miles: { low: 60, unknown: 40 }, eligible: false },
      ],
      null,
    );
    assert.equal(
      routeReason({ plan: p, routeId: "a", system: "us" }),
      "Best available: Route B has 40% of its miles without a forecast, too many to rank. Arrives at the same time.",
    );
  });

  test("every Checkpoint Unknown compares time only and credits no weather", () => {
    const p = plan(
      [
        { id: "a", minutes: 640, miles: { unknown: 900 }, levels: ["unknown"] },
        { id: "b", minutes: 600, miles: { unknown: 900 }, levels: ["unknown"] },
      ],
      "total_time",
    );
    const reason = routeReason({ plan: p, routeId: "b", system: "us" });
    assert.equal(
      reason,
      "Fastest route · weather unavailable: arrives 40 minutes earlier than Route A.",
    );
    assert.doesNotMatch(reason, /recommended|risk|severe/i);
  });

  test("a plan with one Route", () => {
    const p = plan([{ id: "a", minutes: 600, miles: { low: 10 } }], null);
    assert.equal(
      routeReason({ plan: p, routeId: "a", system: "us" }),
      "Recommended: the only Route found for this Trip.",
    );
  });
});

describe("routeReason for an alternative", () => {
  test("explains why it is not the leading Route, in the same comparative form", () => {
    assert.equal(
      routeReason({ plan: SEVERE, routeId: "r0", system: "us" }),
      "Not recommended: 42 Severe miles, 42 more than Route A. Arrives 18 minutes earlier.",
    );
  });

  test("compares with the leading Route on their own deciding level, not the runner-up's", () => {
    const p = plan(
      [
        { id: "a", minutes: 600, miles: { low: 100, severe: 10 } },
        { id: "b", minutes: 610, miles: { low: 100, severe: 30 } },
        { id: "c", minutes: 500, miles: { low: 100, no_travel: 2 } },
      ],
      "severe_mi",
    );
    assert.equal(
      routeReason({ plan: p, routeId: "c", system: "us" }),
      "Not recommended: 2.0 No Travel miles, 2.0 more than Route A. Arrives 1 h 40 min earlier.",
    );
  });

  test("an alternative with too many Unknown miles", () => {
    const p = plan(
      [
        { id: "a", minutes: 600, miles: { low: 90 } },
        { id: "b", minutes: 560, miles: { low: 50, unknown: 50 }, eligible: false },
      ],
      null,
    );
    assert.equal(
      routeReason({ plan: p, routeId: "b", system: "us" }),
      "Not recommended: 50% of its miles have no forecast, too many to rank. Arrives 40 minutes earlier.",
    );
  });

  test("Average risk and total time against the leading Route", () => {
    const p = plan(
      [
        { id: "a", minutes: 600, miles: { low: 10 }, avg: 0.42 },
        { id: "b", minutes: 600, miles: { low: 10 }, avg: 0.6 },
        { id: "c", minutes: 630, miles: { low: 10 }, avg: 0.42 },
      ],
      "avg_risk",
    );
    assert.equal(
      routeReason({ plan: p, routeId: "b", system: "us" }),
      "Not recommended: Average risk 0.60 of 4, 0.18 higher than Route A. Arrives at the same time.",
    );
    assert.equal(
      routeReason({ plan: p, routeId: "c", system: "us" }),
      "Not recommended: same risk as Route A, but arrives 30 minutes later.",
    );
  });

  test("the No safe route and fastest heads", () => {
    const unsafe = plan(
      [
        { id: "a", minutes: 600, miles: { no_travel: 20 } },
        { id: "b", minutes: 540, miles: { no_travel: 25 } },
      ],
      "no_travel_mi",
    );
    assert.equal(
      routeReason({ plan: unsafe, routeId: "b", system: "us" }),
      "More exposed: 25 No Travel miles, 5.0 more than Route A. Arrives 1 h earlier.",
    );
    const blind = plan(
      [
        { id: "a", minutes: 640, miles: { unknown: 900 }, levels: ["unknown"] },
        { id: "b", minutes: 600, miles: { unknown: 900 }, levels: ["unknown"] },
      ],
      "total_time",
    );
    assert.equal(
      routeReason({ plan: blind, routeId: "a", system: "us" }),
      "Not the fastest: arrives 40 minutes later than Route B.",
    );
  });
});
