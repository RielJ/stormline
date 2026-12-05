import assert from "node:assert/strict";
import { test } from "vitest";

import type { PlanRequest } from "@/shared/api/types";

import { formatDeparture, tripCardRows, tripRoute } from "./trip-card-rows.ts";

const REQUEST: PlanRequest = {
  origin: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
  destination: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
  departure_local: "2026-12-03T08:00",
  load_lb: 42_000,
  interval_mi: 25,
  hos: true,
  hos_driven_h: 2,
  hos_since_break_h: 1.5,
};

/** Every row as "label: value", group by group. */
function lines(groups: ReturnType<typeof tripCardRows>): string[][] {
  return groups.map((group) => group.rows.map((row) => `${row.label}: ${row.value}`));
}

test("imperial: the submitted Trip in grouped rows", () => {
  const groups = tripCardRows({ request: REQUEST, timeZone: "America/Chicago", system: "us" });
  assert.deepEqual(
    groups.map((g) => g.id),
    ["places", "trip", "hos"],
  );
  assert.deepEqual(lines(groups), [
    ["Origin: Woodridge, IL", "Destination: Denver, CO"],
    [
      "Departure: Thu, Dec 3, 8:00 AM CST",
      "Load weight: 42,000 lb",
      "Sampling interval: Every 25 mi",
    ],
    ["Hours of Service: On", "Driven this shift: 2 h", "Since last Break: 1.5 h"],
  ]);
});

test("metric: weight and interval convert; places, time and hours stay", () => {
  const groups = tripCardRows({ request: REQUEST, timeZone: "America/Chicago", system: "metric" });
  assert.deepEqual(lines(groups)[1], [
    "Departure: Thu, Dec 3, 8:00 AM CST",
    "Load weight: 19,051 kg",
    "Sampling interval: Every 40 km",
  ]);
  assert.deepEqual(
    lines(groups)[0],
    lines(tripCardRows({ request: REQUEST, timeZone: "America/Chicago", system: "us" }))[0],
  );
  assert.deepEqual(lines(groups)[2], [
    "Hours of Service: On",
    "Driven this shift: 2 h",
    "Since last Break: 1.5 h",
  ]);
});

test("with Hours of Service off, only its state shows", () => {
  const groups = tripCardRows({
    request: { ...REQUEST, hos: false, interval_mi: 10 },
    timeZone: "America/Chicago",
    system: "metric",
  });
  assert.deepEqual(lines(groups)[2], ["Hours of Service: Off"]);
  assert.equal(lines(groups)[1]?.[2], "Sampling interval: Every 16 km");
});

test("the Departure is the origin's wall clock; the zone name follows once known", () => {
  assert.equal(formatDeparture("2026-06-11T08:00", "America/Denver"), "Thu, Jun 11, 8:00 AM MDT");
  assert.equal(formatDeparture("2026-12-03T08:00", undefined), "Thu, Dec 3, 8:00 AM");
});

test("the route title uses each place's first part", () => {
  assert.equal(
    tripRoute({
      origin: { ...REQUEST.origin, label: "Woodridge, IL, USA" },
      destination: REQUEST.destination,
    }),
    "Woodridge → Denver",
  );
});
