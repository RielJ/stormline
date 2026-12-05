import assert from "node:assert/strict";
import { describe, it } from "vitest";

import type { LonLat } from "@/shared/api/types";

import {
  isDrivable,
  metresBetween,
  nearestRoadPoint,
  snapDistanceLabel,
  type Project,
  type RoadFeature,
} from "./road-snap.ts";

const CLICK: LonLat = [-97.6, 38.84];
const M_PER_DEG_LAT = 111_195;

/** A flat projection with `metresPerPx` metres per pixel north-south, y down. */
function flat(metresPerPx: number): Project {
  const pxPerDeg = M_PER_DEG_LAT / metresPerPx;
  return ([lon, lat]) => ({ x: lon * pxPerDeg, y: -lat * pxPerDeg });
}

/** An east-west road `metres` north of the click. */
function roadNorth(metres: number, properties: Record<string, unknown>): RoadFeature {
  const lat = CLICK[1] + metres / M_PER_DEG_LAT;
  return {
    sourceLayer: "transportation",
    properties,
    geometry: {
      type: "LineString",
      coordinates: [
        [CLICK[0] - 0.01, lat],
        [CLICK[0] + 0.01, lat],
      ],
    },
  };
}

describe("isDrivable", () => {
  it("keeps every drivable class", () => {
    for (const cls of [
      "motorway",
      "trunk",
      "primary",
      "secondary",
      "tertiary",
      "minor",
      "service",
    ]) {
      assert.equal(isDrivable(roadNorth(10, { class: cls })), true, cls);
    }
  });

  it("drops paths, footways, cycleways, tracks and steps", () => {
    for (const cls of ["path", "footway", "cycleway", "track", "steps"]) {
      assert.equal(isDrivable(roadNorth(10, { class: cls })), false, cls);
    }
    // OpenMapTiles puts footways and cycleways under class "path" as subclasses.
    assert.equal(isDrivable(roadNorth(10, { class: "path", subclass: "footway" })), false);
    assert.equal(isDrivable(roadNorth(10, { class: "minor", subclass: "steps" })), false);
  });

  it("drops rail, ferries, features with no class and other source layers", () => {
    assert.equal(isDrivable(roadNorth(10, { class: "rail" })), false);
    assert.equal(isDrivable(roadNorth(10, { class: "ferry" })), false);
    assert.equal(isDrivable(roadNorth(10, {})), false);
    assert.equal(
      isDrivable({ ...roadNorth(10, { class: "primary" }), sourceLayer: "water" }),
      false,
    );
  });
});

describe("nearestRoadPoint", () => {
  it("offers the foot of the perpendicular on a drivable road", () => {
    const point = nearestRoadPoint(CLICK, [roadNorth(100, { class: "primary" })], flat(4));
    assert.ok(point);
    assert.ok(Math.abs(point.position[0] - CLICK[0]) < 1e-9);
    assert.ok(Math.abs(point.distanceM - 100) < 1, `${point.distanceM}`);
    assert.ok(Math.abs(point.distancePx - 25) < 0.1, `${point.distancePx}`);
  });

  it("never snaps to a footway or a path, even the nearest", () => {
    const roads = [
      roadNorth(20, { class: "path", subclass: "footway" }),
      roadNorth(30, { class: "path", subclass: "cycleway" }),
      roadNorth(40, { class: "track" }),
    ];
    assert.equal(nearestRoadPoint(CLICK, roads, flat(4)), null);
    const withRoad = nearestRoadPoint(
      CLICK,
      [...roads, roadNorth(150, { class: "service" })],
      flat(4),
    );
    assert.ok(withRoad);
    assert.ok(Math.abs(withRoad.distanceM - 150) < 1);
  });

  it("offers a point only within 48 screen pixels", () => {
    // 4 m per pixel: 48 px is 192 m, inside the 250 m limit, so the pixel limit decides.
    assert.ok(nearestRoadPoint(CLICK, [roadNorth(188, { class: "minor" })], flat(4))); // 47 px
    assert.equal(nearestRoadPoint(CLICK, [roadNorth(196, { class: "minor" })], flat(4)), null); // 49 px
  });

  it("offers a point only within 250 metres", () => {
    // 10 m per pixel: 48 px is 480 m, so the metre limit decides.
    assert.ok(nearestRoadPoint(CLICK, [roadNorth(245, { class: "trunk" })], flat(10)));
    assert.equal(nearestRoadPoint(CLICK, [roadNorth(255, { class: "trunk" })], flat(10)), null);
  });

  it("picks the nearest of several roads and reads MultiLineStrings", () => {
    const far = roadNorth(120, { class: "motorway" });
    const near = roadNorth(60, { class: "secondary" });
    const multi: RoadFeature = {
      ...near,
      geometry: { type: "MultiLineString", coordinates: [near.geometry.coordinates] },
    };
    const point = nearestRoadPoint(CLICK, [far, multi], flat(4));
    assert.ok(point);
    assert.ok(Math.abs(point.distanceM - 60) < 1);
  });

  it("offers nothing with no loaded road geometry or malformed lines", () => {
    assert.equal(nearestRoadPoint(CLICK, [], flat(4)), null);
    const broken: RoadFeature = {
      sourceLayer: "transportation",
      properties: { class: "primary" },
      geometry: { type: "LineString", coordinates: [["x", 1], null] },
    };
    const point: RoadFeature = {
      sourceLayer: "transportation",
      properties: { class: "primary" },
      geometry: { type: "Point", coordinates: CLICK },
    };
    assert.equal(nearestRoadPoint(CLICK, [broken, point], flat(4)), null);
  });

  it("clamps to a segment's end when the click is past it", () => {
    const stub: RoadFeature = {
      sourceLayer: "transportation",
      properties: { class: "service" },
      geometry: {
        type: "LineString",
        coordinates: [
          [CLICK[0] + 0.0005, CLICK[1]],
          [CLICK[0] + 0.01, CLICK[1]],
        ],
      },
    };
    const point = nearestRoadPoint(CLICK, [stub], flat(4));
    assert.ok(point);
    assert.deepEqual(point.position, [CLICK[0] + 0.0005, CLICK[1]]);
  });
});

describe("metresBetween and snapDistanceLabel", () => {
  it("measures ground distance", () => {
    assert.ok(Math.abs(metresBetween([0, 0], [0, 1]) - M_PER_DEG_LAT) < 10);
  });

  it("shows the distance in the global units", () => {
    assert.equal(snapDistanceLabel(120.4, "metric"), "120 m");
    assert.equal(snapDistanceLabel(120.4, "us"), "395 ft");
    assert.equal(snapDistanceLabel(0.2, "us"), "5 ft");
  });
});
