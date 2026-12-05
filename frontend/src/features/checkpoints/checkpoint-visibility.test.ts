import assert from "node:assert/strict";
import { describe, test } from "vitest";

import {
  checkpointsDistinct,
  MIN_MARKER_SPACING_PX,
  type ScreenPoint,
} from "./checkpoint-visibility.ts";

const SIZE = { width: 800, height: 600 };

/** `count` points on a horizontal line `spacing` px apart, from (start, 300). */
function line(count: number, spacing: number, start = 10): ScreenPoint[] {
  return Array.from({ length: count }, (_, i) => ({ x: start + i * spacing, y: 300 }));
}

describe("checkpointsDistinct", () => {
  test("markers closer than the minimum spacing overlap: no chip", () => {
    assert.equal(checkpointsDistinct({ points: line(40, 13), size: SIZE }), false);
  });

  test("markers at the minimum spacing or more are distinct: the chip shows", () => {
    assert.equal(
      checkpointsDistinct({ points: line(30, MIN_MARKER_SPACING_PX), size: SIZE }),
      true,
    );
    assert.equal(checkpointsDistinct({ points: line(20, 27), size: SIZE }), true);
  });

  test("zooming in doubles the spacing, so the same Route turns from overlapping to distinct", () => {
    const overview = line(40, 13);
    const zoomed = overview.map(({ x, y }) => ({ x: x * 2, y }));
    assert.equal(checkpointsDistinct({ points: overview, size: SIZE }), false);
    assert.equal(checkpointsDistinct({ points: zoomed, size: SIZE }), true);
  });

  test("a few close pairs among clear ones still count as distinct", () => {
    const points = [...line(19, 30), { x: 10 + 18 * 30 + 4, y: 300 }];
    assert.equal(checkpointsDistinct({ points, size: SIZE }), true);
  });

  test("many close pairs do not", () => {
    const points = line(20, 30).flatMap((p) => [p, { x: p.x + 4, y: p.y }]);
    assert.equal(checkpointsDistinct({ points, size: SIZE }), false);
  });

  test("only pairs with both ends on screen count", () => {
    // Crowded off screen to the left, clear on screen.
    const points = [...line(30, 3, -200), ...line(20, 30, 20)];
    assert.equal(checkpointsDistinct({ points, size: SIZE }), true);
  });

  test("no Checkpoint on screen: nothing to show", () => {
    assert.equal(checkpointsDistinct({ points: line(10, 40, 2_000), size: SIZE }), false);
    assert.equal(checkpointsDistinct({ points: [], size: SIZE }), false);
  });

  test("a single Checkpoint on screen cannot overlap", () => {
    const points = [
      { x: -500, y: 10 },
      { x: 400, y: 300 },
      { x: 1_500, y: 10 },
    ];
    assert.equal(checkpointsDistinct({ points, size: SIZE }), true);
  });
});
