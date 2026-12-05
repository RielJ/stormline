import assert from "node:assert/strict";
import { test } from "vitest";

import { defaultDeparture } from "./default-departure.ts";

const WOODRIDGE = { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 };
const DENVER = { label: "Denver, CO", lat: 39.7392, lon: -104.9903 };
// 13:30Z on 2026-12-03: 7:30 AM in Chicago, 6:30 AM in Denver.
const NOW = new Date("2026-12-03T13:30:00Z");

test("a draft with an origin and no Departure time departs at the zone's next full hour", () => {
  const draft = { origin: DENVER, departureLocal: null };
  const zone = { origin: DENVER, timeZone: "America/Denver" };
  assert.equal(defaultDeparture(draft, zone, NOW), "2026-12-03T07:00");
});

test("an answer for an origin that is no longer current fills nothing", () => {
  // Swap: Woodridge's answer arrives after Denver became the origin.
  const draft = { origin: DENVER, departureLocal: null };
  const zone = { origin: WOODRIDGE, timeZone: "America/Chicago" };
  assert.equal(defaultDeparture(draft, zone, NOW), null);
});

test("a renamed origin at the same point still takes its zone's answer", () => {
  const draft = { origin: { ...WOODRIDGE, label: "Near Woodridge, IL" }, departureLocal: null };
  const zone = { origin: WOODRIDGE, timeZone: "America/Chicago" };
  assert.equal(defaultDeparture(draft, zone, NOW), "2026-12-03T08:00");
});

test("a Departure time already set is never replaced", () => {
  const draft = { origin: WOODRIDGE, departureLocal: "2026-12-04T15:00" };
  const zone = { origin: WOODRIDGE, timeZone: "America/Chicago" };
  assert.equal(defaultDeparture(draft, zone, NOW), null);
});

test("no draft or no origin fills nothing", () => {
  const zone = { origin: WOODRIDGE, timeZone: "America/Chicago" };
  assert.equal(defaultDeparture(null, zone, NOW), null);
  assert.equal(defaultDeparture({ origin: null, departureLocal: null }, zone, NOW), null);
});
