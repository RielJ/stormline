import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { PlanResponse, RiskLevel } from "@/shared/api/types";
import {
  FASTEST_LABEL,
  RECOMMENDED_LABEL,
  allCheckpointsUnknown,
  leadingRoute,
} from "./leading-route.ts";

/** A Route with `levels` as its Checkpoints' Risk levels. */
function route(id: string, hours: number, levels: RiskLevel[]) {
  return {
    id,
    total_time_s: hours * 3600,
    checkpoints: levels.map((risk_level) => ({ risk_level })),
  };
}

function plan(routes: ReturnType<typeof route>[], recommended: string) {
  return { routes, recommendation: { route_id: recommended } } as unknown as PlanResponse;
}

describe("leadingRoute", () => {
  test("every Checkpoint Unknown: the fastest Route leads, labelled as weather unavailable", () => {
    // The Ranking picked A, but no forecast informed it; B is the fastest.
    const leading = leadingRoute(
      plan(
        [
          route("A", 16, ["unknown", "unknown"]),
          route("B", 14, ["unknown"]),
          route("C", 15, ["unknown", "unknown"]),
        ],
        "A",
      ),
    );
    assert.equal(leading.route.id, "B");
    assert.equal(leading.index, 1);
    assert.equal(leading.kind, "fastest");
    assert.equal(leading.label, FASTEST_LABEL);
    assert.equal(leading.label, "Fastest route · weather unavailable");
    assert.doesNotMatch(leading.label, /recommended/i);
  });

  test("every Checkpoint Unknown with tied times: the earlier letter leads", () => {
    const leading = leadingRoute(
      plan([route("A", 14, ["unknown"]), route("B", 14, ["unknown"])], "B"),
    );
    assert.equal(leading.route.id, "A");
    assert.equal(leading.kind, "fastest");
  });

  test("any known Checkpoint: the Recommended route leads", () => {
    const leading = leadingRoute(
      plan([route("A", 14, ["unknown"]), route("B", 15, ["unknown", "moderate"])], "B"),
    );
    assert.equal(leading.route.id, "B");
    assert.equal(leading.index, 1);
    assert.equal(leading.kind, "recommended");
    assert.equal(leading.label, RECOMMENDED_LABEL);
  });

  test("allCheckpointsUnknown is false as soon as one Checkpoint has a forecast", () => {
    assert.equal(allCheckpointsUnknown(plan([route("A", 1, ["unknown", "low"])], "A")), false);
    assert.equal(allCheckpointsUnknown(plan([route("A", 1, ["unknown"])], "A")), true);
  });
});
