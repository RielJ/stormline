// Runs under `node --test` (see playback-hour.test.ts for the import convention).
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkpointAtMile, nextEvent, routeEvents } from "./route-events.ts";
import { testRoute } from "./test-route.ts";

describe("checkpointAtMile", () => {
  const route = testRoute();
  const mileOf = (mile: number) => checkpointAtMile(route, mile).distance_mi;

  test("is the Checkpoint whose segment holds the mile: halfway to each neighbour", () => {
    assert.equal(mileOf(0), 0);
    assert.equal(mileOf(12.4), 0);
    assert.equal(mileOf(13), 25);
    assert.equal(mileOf(37.4), 25);
    assert.equal(mileOf(62.6), 75);
    assert.equal(mileOf(100), 100);
  });

  test("a segment boundary belongs to the Checkpoint ahead", () => {
    assert.equal(mileOf(12.5), 25);
    assert.equal(mileOf(87.5), 100);
  });
});

describe("routeEvents", () => {
  const route = testRoute();
  const round = (x: number) => Math.round(x * 1e4) / 1e4;

  test("lists departure, Risk level changes, Rest stops and arrival in time order", () => {
    const events = routeEvents(route).map((e) => ({ ...e, h: round(e.h) }));
    assert.deepEqual(events, [
      { kind: "depart", h: 0, mile: 0 },
      // Halfway between the Low and the High Checkpoint, reached after 0.9375 h at 40 mph.
      { kind: "change", h: 0.9375, mile: 37.5, from: "low", to: "high" },
      { kind: "break", h: 1, mile: 40, end: 1.5 },
      // 1.375 h of driving plus the 0.5 h Break.
      { kind: "change", h: 1.875, mile: 62.5, from: "high", to: "severe" },
      { kind: "off_duty", h: 2, mile: 70, end: 12 },
      { kind: "change", h: 12.2917, mile: 87.5, from: "severe", to: "unknown" },
      { kind: "arrive", h: 12.5, mile: 100 },
    ]);
  });
});

describe("nextEvent", () => {
  const events = routeEvents(testRoute());

  test("is the first event still ahead of the truck in time and miles", () => {
    assert.equal(nextEvent(events, 0.5, 20)?.mile, 37.5);
    assert.equal(nextEvent(events, 0.95, 38)?.kind, "break");
  });

  test("skips the Rest stop the truck is parked at", () => {
    assert.equal(nextEvent(events, 1, 40)?.mile, 62.5);
    assert.equal(nextEvent(events, 1.2, 40)?.mile, 62.5);
  });

  test("is arrival last, then nothing", () => {
    assert.equal(nextEvent(events, 12.4, 94)?.kind, "arrive");
    assert.equal(nextEvent(events, 12.5, 100), undefined);
  });
});
