import assert from "node:assert/strict";
import { test } from "vitest";

import { readTripLink, tripFromSearch, tripToSearch } from "./url-trip.ts";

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
  };
  const inputs = tripFromSearch(`?${tripToSearch(request)}`);
  assert.equal(inputs?.hosDrivenH, 5.5);
  assert.equal(inputs?.hosSinceBreakH, 3);

  const rested = tripToSearch({ ...request, hos_driven_h: 0, hos_since_break_h: 0 });
  assert.equal(rested.includes("driven"), false);
});

test("a legacy scenario parameter changes nothing and is never written back", () => {
  const link = `?${PLACES}&depart=2026-12-03T08:00&load=42000&interval=25&hos=1`;
  const plain = tripFromSearch(link);
  const legacy = tripFromSearch(`${link}&scenario=stress`);
  assert.ok(legacy);
  assert.deepEqual(legacy, plain);
  assert.equal("scenario" in legacy, false);

  // The canonical URL is written from the Trip that was read back.
  const { origin, destination, departureLocal, loadLb, intervalMi, hos } = legacy;
  assert.ok(origin && destination && departureLocal && typeof loadLb === "number");
  assert.ok(intervalMi !== undefined && hos !== undefined);
  const written = tripToSearch({
    origin,
    destination,
    departure_local: departureLocal,
    load_lb: loadLb,
    interval_mi: intervalMi,
    hos,
    hos_driven_h: 0,
    hos_since_break_h: 0,
  });
  assert.equal(new URLSearchParams(written).has("scenario"), false);
  assert.deepEqual(tripFromSearch(written), plain);
});

test("hours out of range or since-break above driven are dropped or capped", () => {
  const base = `?${PLACES}&depart=2026-12-03T08:00`;
  assert.equal(tripFromSearch(`${base}&driven=12`)?.hosDrivenH, undefined);
  assert.equal(tripFromSearch(`${base}&driven=2&since_break=5`)?.hosSinceBreakH, 2);
});

test("a link with no Trip parameter is no Trip, even with a legacy scenario", () => {
  assert.deepEqual(readTripLink(""), { kind: "none" });
  assert.deepEqual(readTripLink("?scenario=stress"), { kind: "none" });
});

test("a link with places, departure and load is complete and keeps its valid extras", () => {
  const link = readTripLink(`?${PLACES}&depart=2026-12-03T08:00&load=42000&interval=50&hos=0`);
  assert.equal(link.kind, "complete");
  assert.equal(link.kind === "complete" && link.inputs.loadLb, 42_000);
  assert.equal(link.kind === "complete" && link.inputs.intervalMi, 50);
  assert.equal(link.kind === "complete" && link.inputs.hos, false);
});

test("a link without a load needs attention on the Load weight alone", () => {
  const link = readTripLink(`?${PLACES}&depart=2026-12-03T08:00`);
  assert.equal(link.kind, "needs-attention");
  if (link.kind !== "needs-attention") return;
  assert.deepEqual(link.issues, ["Load weight"]);
  assert.equal(link.inputs.origin?.label, "Woodridge, IL");
  assert.equal(link.inputs.departureLocal, "2026-12-03T08:00");
});

test("an invalid link names each field in form order and keeps the valid ones", () => {
  const link = readTripLink(
    "?from=Woodridge&from_at=91,-88&to=Denver%2C+CO&to_at=39.7392,-104.9903" +
      "&depart=tomorrow&load=99999&interval=7&driven=30",
  );
  assert.equal(link.kind, "needs-attention");
  if (link.kind !== "needs-attention") return;
  assert.deepEqual(link.issues, [
    "Origin",
    "Departure time",
    "Load weight",
    "Sampling interval",
    "Hours of Service",
  ]);
  assert.equal(link.inputs.destination?.label, "Denver, CO");
  assert.equal("origin" in link.inputs, false);
  assert.equal("loadLb" in link.inputs, false);
});
