import { expect, test } from "vitest";

import { AMBIENT_TIMING } from "./ambient-control.ts";
import { INTERSTATES, type LonLat } from "./fleet.ts";
import {
  createMicroTrips,
  FRAGMENT_PX,
  toLonLat,
  toWorld,
  type SpawnPath,
  type TripMotion,
} from "./micro-trips.ts";

const ZOOM = 3.6;
const PATHS: SpawnPath[] = Object.values(INTERSTATES).map((line) =>
  line.map((p: LonLat) => toWorld(p)),
);
const MOVING: TripMotion = {
  fadeMs: AMBIENT_TIMING.trip.fadeMs,
  ease: AMBIENT_TIMING.trip.ease.fn,
  fragmentPx: FRAGMENT_PX,
  still: false,
};

/** Runs a fleet for `seconds` at 10 steps a second; returns the largest count and size seen. */
function simulate({
  seed,
  seconds,
  config = AMBIENT_TIMING.idle,
  motion = MOVING,
}: {
  seed: number;
  seconds: number;
  config?: (typeof AMBIENT_TIMING)["idle" | "static"];
  motion?: TripMotion;
}) {
  const trips = createMicroTrips({ seed, config, motion, now: 0 });
  let maxCount = 0;
  let maxFeatures = 0;
  let maxPoints = 0;
  const counts: number[] = [];
  for (let now = 0; now <= seconds * 1000; now += 100) {
    trips.step(now, { zoom: ZOOM, paths: PATHS });
    const features = trips.features(now, ZOOM, 1);
    const points = features.reduce(
      (sum, f) => sum + (f.geometry.type === "LineString" ? f.geometry.coordinates.length : 1),
      0,
    );
    maxCount = Math.max(maxCount, trips.count());
    maxFeatures = Math.max(maxFeatures, features.length);
    maxPoints = Math.max(maxPoints, points);
    counts.push(trips.count());
  }
  return { maxCount, maxFeatures, maxPoints, counts, trips };
}

test("world coordinates round-trip to [lon, lat]", () => {
  const [lon, lat] = toLonLat(toWorld([-94, 40]));
  expect(lon).toBeCloseTo(-94, 9);
  expect(lat).toBeCloseTo(40, 9);
});

const IDLE_MAX = AMBIENT_TIMING.idle.max;

test("idle micro-trips stay within the cap, with bounded source data", () => {
  // Two minutes covers about nine drive-and-respawn cycles of every slot.
  const { maxCount, maxFeatures, maxPoints, counts } = simulate({ seed: 7, seconds: 120 });
  expect(maxCount).toBeLessThanOrEqual(IDLE_MAX);
  // Two fragments and a marker per trip; a fragment is a few points of a short stretch.
  expect(maxFeatures).toBeLessThanOrEqual(IDLE_MAX * 3);
  expect(maxPoints).toBeLessThanOrEqual(IDLE_MAX * 16);
  // Trips keep coming and going rather than all spawning once.
  expect(new Set(counts.slice(600)).size).toBeGreaterThan(1);
});

test("the static fleet shows at most three, and respawns after its trips end", () => {
  const { maxCount, counts } = simulate({ seed: 3, seconds: 120, config: AMBIENT_TIMING.static });
  expect(maxCount).toBeLessThanOrEqual(AMBIENT_TIMING.static.max);
  // After the first moment with no trip on the map, a trip appears again.
  const firstEmpty = counts.findIndex((n, i) => n === 0 && counts.slice(0, i).some((m) => m > 0));
  expect(firstEmpty).toBeGreaterThan(0);
  expect(counts.slice(firstEmpty).some((n) => n > 0)).toBe(true);
});

test("a seed always gives the same fleet", () => {
  const a = simulate({ seed: 11, seconds: 60 });
  const b = simulate({ seed: 11, seconds: 60 });
  expect(a.counts).toEqual(b.counts);
  expect(a.trips.features(60_000, ZOOM, 1)).toEqual(b.trips.features(60_000, ZOOM, 1));
});

test("no road, no micro-trip", () => {
  const trips = createMicroTrips({
    seed: 1,
    config: AMBIENT_TIMING.idle,
    motion: MOVING,
    now: 0,
  });
  for (let now = 0; now <= 60_000; now += 100) trips.step(now, { zoom: ZOOM, paths: [] });
  expect(trips.count()).toBe(0);
});

test("still micro-trips stay where they spawned", () => {
  const trips = createMicroTrips({
    seed: 5,
    config: AMBIENT_TIMING.idle,
    motion: { ...MOVING, still: true },
    now: 0,
  });
  trips.step(0, { zoom: ZOOM, paths: PATHS });
  expect(trips.count()).toBe(IDLE_MAX);
  const truckAt = (now: number) =>
    trips
      .features(now, ZOOM, 1)
      .filter((f) => f.properties.kind === "truck")
      .map((f) => f.geometry);
  const first = truckAt(0);
  for (let now = 0; now <= 120_000; now += 1000) trips.step(now, { zoom: ZOOM, paths: PATHS });
  expect(truckAt(120_000)).toEqual(first);
  expect(trips.count()).toBe(IDLE_MAX);
});

test("a drained fleet fades out and never spawns again", () => {
  const { trips } = simulate({ seed: 9, seconds: 30 });
  expect(trips.count()).toBeGreaterThan(0);
  trips.drain(30_000, 400);
  for (let now = 30_000; now <= 90_000; now += 100) trips.step(now, { zoom: ZOOM, paths: PATHS });
  expect(trips.count()).toBe(0);
  expect(trips.features(90_000, ZOOM, 1)).toEqual([]);
});

test("a micro-trip's fragment is about 25 px either side of its marker", () => {
  const trips = createMicroTrips({
    seed: 2,
    config: AMBIENT_TIMING.idle,
    motion: { ...MOVING, still: true },
    now: 0,
  });
  trips.step(0, { zoom: ZOOM, paths: PATHS });
  const scale = 512 * 2 ** ZOOM;
  for (const f of trips.features(0, ZOOM, 1)) {
    if (f.geometry.type !== "LineString") continue;
    const world = f.geometry.coordinates.map(([lon, lat]) => toWorld([lon ?? 0, lat ?? 0]));
    let px = 0;
    for (let i = 1; i < world.length; i++) {
      const a = world[i - 1];
      const b = world[i];
      if (a && b) px += Math.hypot(b.x - a.x, b.y - a.y) * scale;
    }
    expect(px).toBeCloseTo(FRAGMENT_PX, 3);
  }
});

test("a paused fleet spawns nothing new; live trips keep going", () => {
  const trips = createMicroTrips({ seed: 5, config: AMBIENT_TIMING.idle, motion: MOVING, now: 0 });
  let now = 0;
  for (; now <= 10_000; now += 100) trips.step(now, { zoom: ZOOM, paths: PATHS });
  expect(trips.count()).toBeGreaterThan(0);
  // Paused for a minute: every trip runs its course and none replaces it.
  for (; now <= 70_000; now += 100) trips.step(now, { zoom: ZOOM, paths: PATHS, paused: true });
  expect(trips.count()).toBe(0);
});

test("refill brings the fleet back to full within about two seconds, then the usual cadence", () => {
  const { max } = AMBIENT_TIMING.idle;
  const trips = createMicroTrips({ seed: 5, config: AMBIENT_TIMING.idle, motion: MOVING, now: 0 });
  let now = 0;
  for (; now <= 5_000; now += 100) trips.step(now, { zoom: ZOOM, paths: PATHS });
  // The camera moved on: every trip leaves, and the fleet stood paused meanwhile.
  const ids = trips.remaining(now, ZOOM).map((t) => t.id);
  trips.retire(ids, now, 400);
  for (const end = now + 2_000; now <= end; now += 100)
    trips.step(now, { zoom: ZOOM, paths: PATHS, paused: true });
  expect(trips.count()).toBe(0);
  // Settled: refill. Full by 1.6 s (plus a trip's own fade-in), not one respawn at a time.
  trips.refill(now, 1_600);
  const start = now;
  for (; now <= start + 2_000; now += 100) trips.step(now, { zoom: ZOOM, paths: PATHS });
  expect(trips.count()).toBe(max);
});
