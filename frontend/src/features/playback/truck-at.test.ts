// Runs under `node --test` (see playback-hour.test.ts for the import convention).
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { drivenTrail, headingAt, tripPath, truckAt } from "./truck-at.ts";
import { testRoute } from "./test-route.ts";

/** [lon, lat] equal to `expected` within ~1 m. */
function assertNear(actual: readonly number[], expected: readonly number[]): void {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, i) => {
    assert.ok(Math.abs(value - (expected[i] ?? NaN)) < 1e-5, `${actual} ≈ ${expected}`);
  });
}

describe("truckAt", () => {
  const route = testRoute();

  test("drives along the profile: 40 mph in the first hour", () => {
    const state = truckAt(route, 0.5);
    assert.equal(state.kind, "driving");
    assert.ok(Math.abs(state.mile - 20) < 1e-9);
    // Mile 20 of 100 is 20% of the polyline's length, across its uneven vertices.
    assertNear(state.lngLat, [0.2, 0]);
  });

  test("stands still at a Break from its start until its end", () => {
    for (const hour of [1, 1.25, 1.49]) {
      const state = truckAt(route, hour);
      assert.equal(state.kind, "break", `hour ${hour}`);
      assert.ok(Math.abs(state.mile - 40) < 1e-9);
      assertNear(state.lngLat, [0.4, 0]);
      assert.equal(state.kind === "break" && state.until, 1.5);
    }
  });

  test("drives on after a Rest stop, its time not counted as driving", () => {
    // 1.75 h after departure: 1.25 h of driving, the last 0.25 h at 60 mph.
    const state = truckAt(route, 1.75);
    assert.equal(state.kind, "driving");
    assert.ok(Math.abs(state.mile - 55) < 1e-9);
  });

  test("stands still through an Off-duty period", () => {
    const state = truckAt(route, 11.9);
    assert.equal(state.kind, "off_duty");
    assert.ok(Math.abs(state.mile - 70) < 1e-9);
    assert.equal(state.kind === "off_duty" && state.until, 12);
    // After it: 1.75 h of driving in all.
    assert.ok(Math.abs(truckAt(route, 12.25).mile - 85) < 1e-9);
  });

  test("arrives at the destination at the Route's total time and stays there", () => {
    for (const hour of [12.5, 30, 48]) {
      const state = truckAt(route, hour);
      assert.equal(state.kind, "arrived", `hour ${hour}`);
      assert.equal(state.mile, 100);
      assertNear(state.lngLat, [1, 0]);
    }
    assert.equal(truckAt(route, 12.49).kind, "driving");
  });

  test("waits at the origin before the Departure time", () => {
    const state = truckAt(route, -1);
    assert.equal(state.kind, "driving");
    assert.equal(state.mile, 0);
    assertNear(state.lngLat, [0, 0]);
  });

  test("without a profile, drives at an even pace over the Route's drive time", () => {
    const even = { ...testRoute(), profile: [], rest_stops: [], total_time_s: 7200 };
    assert.ok(Math.abs(truckAt(even, 0.5).mile - 25) < 1e-9);
    assert.equal(truckAt(even, 2).kind, "arrived");
  });
});

describe("tripPath", () => {
  test("times each vertex by its ETA and holds the truck still at each Rest stop", () => {
    const { path, timestamps } = tripPath(testRoute());
    // Vertices at miles 0, 10, 25 and 100; the Break at mile 40, the Off-duty at mile 70.
    assertNear(path.flat(), [0, 0, 0.1, 0, 0.25, 0, 0.4, 0, 0.4, 0, 0.7, 0, 0.7, 0, 1, 0]);
    assertNear(timestamps, [0, 0.25, 0.625, 1, 1.5, 2, 12, 12.5]);
  });
});

describe("headingAt", () => {
  test("is the compass bearing of the road ahead, clockwise from north", () => {
    const north = {
      ...testRoute(),
      polyline: [
        [0, 0],
        [0, 1],
      ] satisfies [number, number][],
    };
    assert.ok(Math.abs(headingAt(north, 50)) < 1e-6);
    assert.ok(Math.abs(headingAt(testRoute(), 50) - 90) < 1e-6);
  });

  test("keeps the last stretch's heading at the destination", () => {
    assert.ok(Math.abs(headingAt(testRoute(), 100) - 90) < 1e-6);
  });
});

describe("drivenTrail", () => {
  test("is the road driven so far, one piece per Checkpoint segment in its Risk level", () => {
    const trail = drivenTrail(testRoute(), 30);
    assert.deepEqual(
      trail.map((piece) => piece.level),
      ["low", "low"],
    );
    assertNear(trail[0]?.path.flat() ?? [], [0, 0, 0.1, 0, 0.125, 0]);
    assertNear(trail[1]?.path.flat() ?? [], [0.125, 0, 0.25, 0, 0.3, 0]);
  });

  test("is empty at the origin", () => {
    assert.deepEqual(drivenTrail(testRoute(), 0), []);
  });
});
