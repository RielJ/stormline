import assert from "node:assert/strict";
import { test } from "vitest";

import type { PlanResponse } from "@/shared/api/types";
import { testRoute } from "@/features/playback/test-route";
import { routeBounds } from "@/features/routes/route-bounds";

function planOf(routes: PlanResponse["routes"]): PlanResponse {
  return {
    plan_id: "p",
    timezone: "UTC",
    notice: null,
    routes,
    recommendation: { route_id: "r0", deciding_tier: null, why: [], all_no_travel: false },
    forecast: {
      planned_at: "2026-12-03T12:00:00Z",
      providers: ["Fixture"],
      updated_at: "2026-12-03T12:00:00Z",
      stale_at: "2026-12-03T13:00:00Z",
      coverage: 1,
      replay: false,
    },
  };
}

test("frames every Route of the plan, not only the first", () => {
  const detour = {
    ...testRoute(),
    id: "r1",
    polyline: [
      [0, 0],
      [2, -1],
      [3, 1],
    ] satisfies [number, number][],
  };
  // testRoute runs lon 0 to 1 along the equator.
  assert.deepEqual(routeBounds(planOf([testRoute(), detour])), [
    [0, -1],
    [3, 1],
  ]);
});

test("a plan without Routes has no box", () => {
  assert.equal(routeBounds(planOf([])), null);
});
