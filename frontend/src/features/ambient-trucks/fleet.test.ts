import assert from "node:assert/strict";
import { test } from "node:test";

import { FLEET, INTERSTATES, placeTruck, pointAlong, type LonLat } from "./fleet.ts";

const EAST: LonLat[] = [
  [0, 0],
  [10, 0],
];

function close(actual: number, expected: number, message?: string) {
  assert.ok(Math.abs(actual - expected) < 1e-9, message ?? `${actual} ≉ ${expected}`);
}

test("a fraction places the point that far along, heading along the line", () => {
  const mid = pointAlong(EAST, 0.5);
  close(mid.lon, 5);
  close(mid.lat, 0);
  close(mid.bearing, 90);
  close(pointAlong(EAST, 0).lon, 0);
  close(pointAlong([...EAST].reverse(), 0.25).bearing, 270);
});

test("fractions wrap, so a lap starts over at the beginning", () => {
  close(pointAlong(EAST, 1.25).lon, 2.5);
  close(pointAlong(EAST, -0.25).lon, 7.5);
});

test("distance is shared across steps by length, not by step count", () => {
  const bent: LonLat[] = [
    [0, 0],
    [0, 1],
    [0, 4],
  ];
  // A quarter of 4 units is 1 unit: the end of the short first step.
  close(pointAlong(bent, 0.25).lat, 1);
  close(pointAlong(bent, 0.625).lat, 2.5);
  close(pointAlong(bent, 0.625).bearing, 0);
});

test("a one-point line places the truck on it", () => {
  assert.deepEqual(pointAlong([[3, 4]], 0.7), { lon: 3, lat: 4, bearing: 0 });
});

test("a truck moves over time, the right way, and stays on the continent", () => {
  const truck = { road: "I-80", reverse: false, lapSeconds: 100, offset: 0 } as const;
  assert.deepEqual(placeTruck(truck, 0), {
    lon: -122.42,
    lat: 37.77,
    bearing: placeTruck(truck, 0).bearing,
  });
  assert.ok(
    placeTruck(truck, 50).lon > placeTruck(truck, 10).lon,
    "I-80 eastbound gains longitude",
  );
  const back = { ...truck, reverse: true };
  assert.ok(placeTruck(back, 50).lon < placeTruck(back, 10).lon, "westbound loses it");

  for (const t of FLEET) {
    for (const s of [0, 17, 99, 1000]) {
      const p = placeTruck(t, s);
      assert.ok(p.lon > -125 && p.lon < -66 && p.lat > 24 && p.lat < 50, `${t.road} at ${s}s`);
    }
  }
  assert.ok(Object.values(INTERSTATES).every((line) => line.length >= 2));
});
