import { expect, test } from "vitest";

import { landRuns, syntheticRoads, totalLength } from "./synthetic-roads.ts";

const VIEWPORT = { width: 1280, height: 800 };

test("a seed always gives the same roads, all inside the viewport", () => {
  const roads = syntheticRoads({ seed: 3, viewport: VIEWPORT });
  expect(roads).toHaveLength(8);
  expect(syntheticRoads({ seed: 3, viewport: VIEWPORT })).toEqual(roads);
  expect(syntheticRoads({ seed: 4, viewport: VIEWPORT })).not.toEqual(roads);
  for (const road of roads)
    for (const p of road) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(VIEWPORT.width);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(VIEWPORT.height);
    }
});

test("roads are long, smooth curves, spread over the view", () => {
  const roads = syntheticRoads({ seed: 11, viewport: VIEWPORT });
  // Together they cross the view several times over.
  expect(totalLength(roads)).toBeGreaterThan(3 * VIEWPORT.width);
  for (const road of roads) {
    for (let i = 2; i < road.length; i++) {
      const [a, b, c] = [road[i - 2]!, road[i - 1]!, road[i]!];
      const turn = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
      const wrapped = Math.atan2(Math.sin(turn), Math.cos(turn));
      expect(Math.abs(wrapped)).toBeLessThan(0.1);
    }
  }
  // Not all in one corner.
  const xs = roads.flat().map((p) => p.x);
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(VIEWPORT.width / 2);
});

test("roads are cut where they cross water", () => {
  const line = Array.from({ length: 10 }, (_, i) => ({ x: i * 20, y: 0 }));
  const runs = landRuns(line, (p) => p.x >= 60 && p.x <= 100);
  expect(runs.map((run) => run.map((p) => p.x))).toEqual([
    [0, 20, 40],
    [120, 140, 160, 180],
  ]);
  expect(landRuns(line, () => true)).toEqual([]);
  expect(landRuns(line, () => false)).toEqual([line]);
});
