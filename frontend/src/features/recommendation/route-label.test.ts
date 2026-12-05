import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { PlanResponse, RiskLevel, RouteSummary } from "@/shared/api/types";
import { leadingRoute } from "./leading-route.ts";
import { leadingRouteLabel } from "./route-label.ts";

type LevelMiles = RouteSummary["level_miles"];

const NO_MILES: LevelMiles = {
  low: 0,
  moderate: 0,
  high: 0,
  severe: 0,
  no_travel: 0,
  unknown: 0,
};

type RouteSpec = { id: string; hours: number; levels: RiskLevel[]; miles: Partial<LevelMiles> };

function route({ id, hours, levels, miles }: RouteSpec) {
  return {
    id,
    total_time_s: hours * 3600,
    checkpoints: levels.map((risk_level) => ({ risk_level })),
    summary: { level_miles: { ...NO_MILES, ...miles }, eligible: true, avg_risk: 0 },
  };
}

/** Only the fields the label reads; the API lists Routes best first. */
function plan(routes: RouteSpec[], recommended: string): PlanResponse {
  return {
    routes: routes.map(route),
    recommendation: { route_id: recommended, deciding_tier: null, why: [], all_no_travel: false },
  } as unknown as PlanResponse;
}

describe("leadingRouteLabel", () => {
  test("rule 1: every Checkpoint Unknown leads with the fastest Route, weather unavailable", () => {
    const p = plan(
      [
        { id: "A", hours: 16, levels: ["unknown"], miles: { unknown: 900, no_travel: 0 } },
        { id: "B", hours: 14, levels: ["unknown"], miles: { unknown: 950 } },
      ],
      "A",
    );
    const label = leadingRouteLabel(p);
    assert.equal(label.kind, "fastest");
    assert.equal(label.text, "Fastest route · weather unavailable");
    assert.equal(label.route.id, "B");
    assert.equal(label.index, 1);
  });

  test("rule 1 wins over rule 2: all Unknown is never No safe route", () => {
    // No Travel miles cannot come from Unknown Checkpoints, but the precedence still holds.
    const p = plan(
      [
        { id: "A", hours: 15, levels: ["unknown"], miles: { no_travel: 5, unknown: 900 } },
        { id: "B", hours: 14, levels: ["unknown"], miles: { no_travel: 5, unknown: 900 } },
      ],
      "A",
    );
    assert.equal(leadingRouteLabel(p).kind, "fastest");
  });

  test("rule 2: every Route with No Travel miles leads with the least exposed, No safe route", () => {
    const p = plan(
      [
        { id: "A", hours: 16, levels: ["no_travel"], miles: { no_travel: 20, unknown: 3 } },
        { id: "B", hours: 14, levels: ["no_travel"], miles: { no_travel: 140 } },
      ],
      "A",
    );
    const label = leadingRouteLabel(p);
    assert.equal(label.kind, "no_safe_route");
    assert.equal(label.text, "No safe route");
    assert.equal(label.route.id, "A");
    assert.doesNotMatch(label.text, /recommended/i);
  });

  test("rule 3: the leading Route with any Unknown miles is Best available", () => {
    const p = plan(
      [
        { id: "A", hours: 15, levels: ["low", "unknown"], miles: { low: 800, unknown: 0.4 } },
        { id: "B", hours: 14, levels: ["severe"], miles: { severe: 30, no_travel: 10 } },
      ],
      "A",
    );
    const label = leadingRouteLabel(p);
    assert.equal(label.kind, "best_available");
    assert.equal(label.text, "Best available");
  });

  test("rule 4: otherwise the leading Route is Recommended", () => {
    const p = plan(
      [
        { id: "A", hours: 15, levels: ["low"], miles: { low: 800 } },
        { id: "B", hours: 14, levels: ["unknown"], miles: { severe: 10, unknown: 50 } },
      ],
      "A",
    );
    const label = leadingRouteLabel(p);
    assert.equal(label.kind, "recommended");
    assert.equal(label.text, "Recommended");
    assert.equal(label.index, 0);
  });

  test("the card leads with the same Route as the reveal, for both kinds of leading Route", () => {
    const known = plan(
      [
        { id: "A", hours: 15, levels: ["low"], miles: { low: 800 } },
        { id: "B", hours: 14, levels: ["moderate"], miles: { moderate: 800 } },
      ],
      "A",
    );
    const unknown = plan(
      [
        { id: "A", hours: 15, levels: ["unknown"], miles: { unknown: 800 } },
        { id: "B", hours: 14, levels: ["unknown"], miles: { unknown: 800 } },
      ],
      "A",
    );
    assert.equal(leadingRoute(known).kind, "recommended");
    assert.equal(leadingRouteLabel(known).route.id, leadingRoute(known).route.id);
    assert.equal(leadingRoute(unknown).kind, "fastest");
    assert.equal(leadingRouteLabel(unknown).route.id, leadingRoute(unknown).route.id);
  });
});
