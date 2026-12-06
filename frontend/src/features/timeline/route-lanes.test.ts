import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { PlanResponse } from "@/shared/api/types";
import { testRoute } from "@/features/playback/test-route";
import { laneOf, timelineAxis } from "@/features/timeline/route-lanes";

const round = (hours: number) => Number(hours.toFixed(4));

/** test-route.ts departs at 14:00 UTC on Thursday 3 December 2026 (8 AM in Chicago). */
function planIn(timezone: string): PlanResponse {
  return {
    plan_id: "p",
    timezone,
    notice: null,
    routes: [testRoute()],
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

describe("laneOf", () => {
  test("places each Checkpoint's level at its hour after departure, around the Rest stops", () => {
    const lane = laneOf(testRoute());
    assert.equal(lane.totalH, 12.5);
    assert.deepEqual(
      lane.rests.map(({ kind, startH, endH }) => ({ kind, startH, endH })),
      [
        { kind: "break", startH: 1, endH: 1.5 },
        { kind: "off_duty", startH: 2, endH: 12 },
      ],
    );
    // Low until the Break, High between the Break and Off-duty, then Severe until halfway
    // to the Unknown arrival Checkpoint (hours 12 + 1/12 and 12.5).
    assert.deepEqual(
      lane.pieces.map(({ level, h0, h1 }) => [level, round(h0), round(h1)]),
      [
        ["low", 0, 1],
        ["high", 1.5, 2],
        ["severe", 12, 12.2917],
        ["unknown", 12.2917, 12.5],
      ],
    );
  });
});

describe("timelineAxis", () => {
  test("shades 6 PM to 6 AM and marks each local midnight in the plan's zone", () => {
    const axis = timelineAxis(planIn("America/Chicago"));
    assert.deepEqual(axis.nights, [
      { h0: 10, h1: 22 },
      { h0: 34, h1: 46 },
    ]);
    assert.deepEqual(axis.midnights, [
      { h: 16, day: "Fri" },
      { h: 40, day: "Sat" },
    ]);
  });

  test("the same departure in UTC moves the nights and midnights", () => {
    const axis = timelineAxis(planIn("UTC"));
    assert.deepEqual(axis.nights[0], { h0: 4, h1: 16 });
    assert.deepEqual(axis.midnights[0], { h: 10, day: "Fri" });
  });
});
