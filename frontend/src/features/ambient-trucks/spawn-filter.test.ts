import { describe, expect, test } from "vitest";

import {
  CLEARANCE_PX,
  safeRuns,
  stretchIsClear,
  type Obstacle,
  type ObstacleKind,
  type Px,
} from "./spawn-filter.ts";

const VIEWPORT = { width: 800, height: 400 };
/** A straight road across the middle of the viewport. */
const ROAD: Px[] = [
  { x: 0, y: 200 },
  { x: 800, y: 200 },
];
const MIN_LENGTH = 2 * 25 + 20;

const near = 40;

function obstacleOf(kind: ObstacleKind, at: Px): Obstacle {
  return kind === "route"
    ? {
        kind,
        line: [
          { x: at.x, y: 0 },
          { x: at.x, y: at.y },
        ],
      }
    : { kind, at };
}

/** Distance from `p` to the nearest point of an obstacle. */
function distanceTo(obstacle: Obstacle, p: Px): number {
  if (obstacle.kind !== "route") return Math.hypot(p.x - obstacle.at.x, p.y - obstacle.at.y);
  // The test routes are vertical segments from y = 0.
  const [top, bottom] = obstacle.line;
  if (!top || !bottom) return Infinity;
  const y = Math.max(top.y, Math.min(bottom.y, p.y));
  return Math.hypot(p.x - top.x, p.y - y);
}

const KINDS: ObstacleKind[] = ["route", "checkpoint", "rest-stop", "truck", "endpoint"];

describe.each(KINDS)("a %s", (kind) => {
  // It sits `near` px from the road, in the middle.
  const obstacle = obstacleOf(kind, { x: 400, y: 200 - near });

  test(`rejects every stretch of road within ${CLEARANCE_PX} px of it`, () => {
    const runs = safeRuns({
      roads: [ROAD],
      obstacles: [obstacle],
      viewport: VIEWPORT,
      minLengthPx: MIN_LENGTH,
    });
    // The road is cut in two, one run either side.
    expect(runs).toHaveLength(2);
    for (const run of runs) {
      for (const p of run) expect(distanceTo(obstacle, p)).toBeGreaterThanOrEqual(CLEARANCE_PX);
    }
  });

  test("rejects a trip whose fragment passes it", () => {
    const stretch = [
      { x: 300, y: 200 },
      { x: 500, y: 200 },
    ];
    expect(stretchIsClear({ stretch, obstacles: [obstacle] })).toBe(false);
    const away = [
      { x: 20, y: 200 },
      { x: 120, y: 200 },
    ];
    expect(stretchIsClear({ stretch: away, obstacles: [obstacle] })).toBe(true);
  });
});

test("a road with nothing near it is one clear run", () => {
  const runs = safeRuns({
    roads: [ROAD],
    obstacles: [{ kind: "checkpoint", at: { x: 400, y: 20 } }],
    viewport: VIEWPORT,
    minLengthPx: MIN_LENGTH,
  });
  expect(runs).toHaveLength(1);
});

test("no clear road segment means no spawn", () => {
  const obstacles: Obstacle[] = [
    {
      kind: "route",
      line: [
        { x: 0, y: 210 },
        { x: 800, y: 210 },
      ],
    },
  ];
  expect(
    safeRuns({ roads: [ROAD], obstacles, viewport: VIEWPORT, minLengthPx: MIN_LENGTH }),
  ).toEqual([]);
});

test("a road outside the viewport is no spawn", () => {
  const off: Px[] = [
    { x: 0, y: 500 },
    { x: 800, y: 500 },
  ];
  expect(safeRuns({ roads: [off], obstacles: [], viewport: VIEWPORT, minLengthPx: 10 })).toEqual(
    [],
  );
});

test("too short a clear run is no spawn", () => {
  const obstacles: Obstacle[] = [
    { kind: "endpoint", at: { x: 300, y: 200 } },
    { kind: "endpoint", at: { x: 420, y: 200 } },
  ];
  const runs = safeRuns({ roads: [ROAD], obstacles, viewport: VIEWPORT, minLengthPx: 200 });
  // The 24 px gap between the two clearances is too short; only the outer runs remain.
  for (const run of runs) for (const p of run) expect(p.x < 300 || p.x > 420).toBe(true);
});
