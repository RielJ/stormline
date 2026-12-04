import assert from "node:assert/strict";
import { test } from "node:test";

import { HAULS, straightLineMi, suggestDestinations } from "./suggest.ts";

const WOODRIDGE = { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 };

test("straight-line distance matches a known pair (Chicago to Denver, about 920 mi)", () => {
  const chicago = { label: "Chicago", lat: 41.8781, lon: -87.6298 };
  const denver = { label: "Denver", lat: 39.7392, lon: -104.9903 };
  const mi = straightLineMi(chicago, denver);
  assert.ok(mi > 900 && mi < 930, `got ${mi}`);
});

test("an origin in the middle of the country gets a short, a medium and a long haul", () => {
  const list = suggestDestinations(WOODRIDGE);
  assert.deepEqual(
    list.map((s) => s.haul),
    ["short", "medium", "long"],
  );
  for (const s of list) {
    const band = HAULS.find((h) => h.haul === s.haul);
    assert.ok(band && s.approxMi >= band.min - 10 && s.approxMi <= band.max + 10, s.place.label);
  }
});

test("the three suggestions are different places, none at the origin", () => {
  const labels = suggestDestinations(WOODRIDGE).map((s) => s.place.label);
  assert.equal(new Set(labels).size, labels.length);
  assert.ok(!labels.includes("Chicago, IL"), "Chicago is 25 mi away, too close for any haul");
});

test("each haul takes the hub closest to its target", () => {
  const hubs = [
    { label: "Near", lat: 41.747, lon: -84.0 }, // ~250 mi by road
    { label: "Nearer target", lat: 41.747, lon: -83.3 },
    { label: "Mid", lat: 41.747, lon: -77.0 },
  ];
  const short = suggestDestinations(WOODRIDGE, hubs).find((s) => s.haul === "short");
  const distances = hubs.map((h) => Math.abs(straightLineMi(WOODRIDGE, h) * 1.2 - 250));
  const expected = hubs[distances.indexOf(Math.min(...distances))]?.label;
  assert.equal(short?.place.label, expected);
});

test("a haul with no hub in its band is left out", () => {
  const onlyShort = [{ label: "Milwaukee, WI", lat: 43.0389, lon: -87.9065 }]; // ~110 mi
  assert.deepEqual(suggestDestinations(WOODRIDGE, onlyShort), []);
});

test("rough miles round to 10", () => {
  for (const s of suggestDestinations(WOODRIDGE)) assert.equal(s.approxMi % 10, 0);
});
