// Runs under `node --test` (see features/playback/playback-hour.test.ts for the import
// convention: values only from relative siblings with `.ts`, `@/` only for types).
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Checkpoint, PlanRoute, RestStop, RiskLevel } from "@/shared/api/types";

import { keyNodes } from "./key-nodes.ts";

const DEPART = Date.parse("2026-12-03T14:00:00Z");

/** An ISO instant `hours` after the test departure. */
function at(hours: number): string {
  return new Date(DEPART + hours * 3_600_000).toISOString();
}

type CheckpointInput = { mile: number; etaH: number; level: RiskLevel };

function checkpoint({ mile, etaH, level }: CheckpointInput): Checkpoint {
  const unknown = level === "unknown";
  return {
    position: [mile / 100, 0],
    distance_mi: mile,
    eta_utc: at(etaH),
    owned_mi: 25,
    wind_mph: unknown ? null : 10,
    rain_in: unknown ? null : 0,
    snow_in: unknown ? null : 0,
    gust_mph: null,
    levels: null,
    risk_level: level,
    deciding_condition: null,
    load_rule: null,
  };
}

type RestInput = { kind: RestStop["kind"]; mile: number; startH: number; endH: number };

/**
 * A Route along the equator from lon 0 to lon `distanceMi / 100`, driven at a steady 50 mph,
 * so Route mile `m` sits at lon `m / 100`.
 */
function route({
  distanceMi,
  checkpoints,
  restStops = [],
}: {
  distanceMi: number;
  checkpoints: CheckpointInput[];
  restStops?: RestInput[];
}): PlanRoute {
  const driveS = (distanceMi / 50) * 3600;
  const restS = restStops.reduce((sum, s) => sum + (s.endH - s.startH) * 3600, 0);
  const end = distanceMi / 100;
  return {
    id: "r0",
    polyline: [
      [0, 0],
      [end / 4, 0],
      [end, 0],
    ],
    distance_mi: distanceMi,
    drive_time_s: driveS,
    total_time_s: driveS + restS,
    eta_utc: at((driveS + restS) / 3600),
    summary: {
      level_miles: { low: 0, moderate: 0, high: 0, severe: 0, no_travel: 0, unknown: 0 },
      avg_risk: null,
      eligible: true,
    },
    rest_stops: restStops.map((s) => ({
      kind: s.kind,
      position: [s.mile / 100, 0],
      start_utc: at(s.startH),
      end_utc: at(s.endH),
    })),
    checkpoints: checkpoints.map(checkpoint),
    profile: [
      { distance_mi: 0, drive_time_s: 0 },
      { distance_mi: distanceMi, drive_time_s: driveS },
    ],
  };
}

const round = (x: number) => Math.round(x * 1e6) / 1e6;

describe("keyNodes", () => {
  test("a Low → Moderate → Low Route has two changes, halfway between the Checkpoints that differ, at the later ETA", () => {
    const r = route({
      distanceMi: 100,
      checkpoints: [
        { mile: 0, etaH: 0, level: "low" },
        { mile: 25, etaH: 0.5, level: "low" },
        { mile: 50, etaH: 1, level: "moderate" },
        { mile: 75, etaH: 1.5, level: "moderate" },
        { mile: 100, etaH: 2, level: "low" },
      ],
    });
    const changes = keyNodes(r).filter((n) => n.kind === "level_change");
    assert.deepEqual(
      changes.map((n) => ({
        from: n.from,
        to: n.to,
        mile: n.mile,
        etaUtc: n.etaUtc,
        position: n.position.map(round),
      })),
      [
        { from: "low", to: "moderate", mile: 37.5, etaUtc: at(1), position: [0.375, 0] },
        { from: "moderate", to: "low", mile: 87.5, etaUtc: at(2), position: [0.875, 0] },
      ],
    );
  });

  test("a Break and an Off-duty period stand at the mile driven before them, with the nearest Checkpoint's level outside", () => {
    // 50 mph: the Break comes after 3.2 h of driving (mile 160), the Off-duty period after
    // 7.2 h (mile 360, 7.7 h after departure counting the Break). Checkpoint ETAs count the
    // Rest stops before them.
    const r = route({
      distanceMi: 500,
      checkpoints: [
        { mile: 0, etaH: 0, level: "low" },
        { mile: 100, etaH: 2, level: "low" },
        { mile: 200, etaH: 4.5, level: "moderate" },
        { mile: 300, etaH: 6.5, level: "high" },
        { mile: 400, etaH: 18.5, level: "high" },
        { mile: 500, etaH: 20.5, level: "low" },
      ],
      restStops: [
        { kind: "break", mile: 160, startH: 3.2, endH: 3.7 },
        { kind: "off_duty", mile: 360, startH: 7.7, endH: 17.7 },
      ],
    });
    const stops = keyNodes(r).flatMap((n) =>
      n.kind === "break" || n.kind === "off_duty"
        ? [
            {
              kind: n.kind,
              mile: round(n.mile),
              level: n.level,
              etaUtc: n.etaUtc,
              endUtc: n.endUtc,
              position: n.position,
            },
          ]
        : [],
    );
    assert.deepEqual(stops, [
      {
        kind: "break",
        mile: 160,
        level: "moderate",
        etaUtc: at(3.2),
        endUtc: at(3.7),
        position: [1.6, 0],
      },
      {
        kind: "off_duty",
        mile: 360,
        level: "high",
        etaUtc: at(7.7),
        endUtc: at(17.7),
        position: [3.6, 0],
      },
    ]);
  });

  test("a Break and a change in the same hour keep mile order, and every node is numbered from 1", () => {
    // The Break comes after 1 h of driving at mile 50, where a Moderate Checkpoint stands
    // with the Break's start as its ETA; the change to it sits at mile 37.5, same ETA.
    const r = route({
      distanceMi: 100,
      checkpoints: [
        { mile: 0, etaH: 0, level: "low" },
        { mile: 25, etaH: 0.5, level: "low" },
        { mile: 50, etaH: 1, level: "moderate" },
        { mile: 75, etaH: 2, level: "moderate" },
        { mile: 100, etaH: 2.5, level: "moderate" },
      ],
      restStops: [{ kind: "break", mile: 50, startH: 1, endH: 1.5 }],
    });
    assert.deepEqual(
      keyNodes(r).map((node) => ({ n: node.n, kind: node.kind, mile: round(node.mile) })),
      [
        { n: 1, kind: "depart", mile: 0 },
        { n: 2, kind: "level_change", mile: 37.5 },
        { n: 3, kind: "break", mile: 50 },
        { n: 4, kind: "arrive", mile: 100 },
      ],
    );
  });

  test("a Route with no change and no Rest stop has only its departure and arrival", () => {
    const r = route({
      distanceMi: 100,
      checkpoints: [
        { mile: 0, etaH: 0, level: "high" },
        { mile: 50, etaH: 1, level: "high" },
        { mile: 100, etaH: 2, level: "high" },
      ],
    });
    assert.deepEqual(
      keyNodes(r).map(({ n, kind, etaUtc, h, mile, position, level }) => ({
        n,
        kind,
        etaUtc,
        h,
        mile,
        position,
        level,
      })),
      [
        { n: 1, kind: "depart", etaUtc: at(0), h: 0, mile: 0, position: [0, 0], level: "high" },
        { n: 2, kind: "arrive", etaUtc: at(2), h: 2, mile: 100, position: [1, 0], level: "high" },
      ],
    );
  });
});
