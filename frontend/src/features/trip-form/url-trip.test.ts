import assert from "node:assert/strict";
import { test } from "node:test";

import { tripFromSearch, tripToSearch } from "./url-trip.ts";

const PLACES =
  "from=Woodridge%2C+IL&from_at=41.747,-88.0503&to=Denver%2C+CO&to_at=39.7392,-104.9903";

test("a link with a load fills the Load weight", () => {
  const inputs = tripFromSearch(`?${PLACES}&depart=2026-12-03T08:00&load=42000`);
  assert.equal(inputs?.loadLb, 42_000);
});

test("a link without a load leaves the Load weight blank, with no default", () => {
  const inputs = tripFromSearch(`?${PLACES}&depart=2026-12-03T08:00`);
  assert.ok(inputs);
  assert.equal("loadLb" in inputs, false);
});

test("hours already driven round-trip through the link, and a rested driver adds nothing", () => {
  const request = {
    origin: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
    destination: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
    departure_local: "2026-12-03T08:00",
    load_lb: 42_000,
    interval_mi: 25 as const,
    hos: true,
    hos_driven_h: 5.5,
    hos_since_break_h: 3,
    scenario: "live" as const,
  };
  const inputs = tripFromSearch(`?${tripToSearch(request)}`);
  assert.equal(inputs?.hosDrivenH, 5.5);
  assert.equal(inputs?.hosSinceBreakH, 3);

  const rested = tripToSearch({ ...request, hos_driven_h: 0, hos_since_break_h: 0 });
  assert.equal(rested.includes("driven"), false);
});

test("hours out of range or since-break above driven are dropped or capped", () => {
  const base = `?${PLACES}&depart=2026-12-03T08:00`;
  assert.equal(tripFromSearch(`${base}&driven=12`)?.hosDrivenH, undefined);
  assert.equal(tripFromSearch(`${base}&driven=2&since_break=5`)?.hosSinceBreakH, 2);
});
