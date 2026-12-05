import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { SHEET_PEEK, sheetHeights } from "@/shared/layout/layout-metrics";
import { FLICK_VELOCITY, sheetSnapTarget } from "./sheet-snap.ts";

const heights = { peek: 132, half: 300, full: 600 } as const;
const SLOW = FLICK_VELOCITY / 4;
const FAST = FLICK_VELOCITY * 3;

describe("a slow release", () => {
  test("goes to the nearest height and never bounces", () => {
    assert.deepEqual(sheetSnapTarget(150, 0, heights), { snap: "peek", flick: false });
    assert.deepEqual(sheetSnapTarget(240, SLOW, heights), { snap: "half", flick: false });
    assert.deepEqual(sheetSnapTarget(420, -SLOW, heights), { snap: "half", flick: false });
    assert.deepEqual(sheetSnapTarget(470, 0, heights), { snap: "full", flick: false });
  });

  test("against its direction still goes to the nearest height", () => {
    // Drifting down a little after dragging most of the way up.
    assert.deepEqual(sheetSnapTarget(560, -SLOW, heights), { snap: "full", flick: false });
  });

  test("just under the flick speed is still slow", () => {
    const almost = FLICK_VELOCITY - 0.01;
    assert.deepEqual(sheetSnapTarget(140, almost, heights), { snap: "peek", flick: false });
  });
});

describe("a flick", () => {
  test("moves on to the next height in its direction, from anywhere between", () => {
    assert.deepEqual(sheetSnapTarget(140, FAST, heights), { snap: "half", flick: true });
    assert.deepEqual(sheetSnapTarget(310, FAST, heights), { snap: "full", flick: true });
    assert.deepEqual(sheetSnapTarget(590, -FAST, heights), { snap: "half", flick: true });
    assert.deepEqual(sheetSnapTarget(290, -FAST, heights), { snap: "peek", flick: true });
  });

  test("from exactly a height leaves it", () => {
    assert.deepEqual(sheetSnapTarget(300, FAST, heights), { snap: "full", flick: true });
    assert.deepEqual(sheetSnapTarget(300, -FAST, heights), { snap: "peek", flick: true });
  });

  test("at exactly the flick speed counts", () => {
    assert.deepEqual(sheetSnapTarget(140, FLICK_VELOCITY, heights), { snap: "half", flick: true });
  });
});

describe("the edges", () => {
  test("a flick past the last height stays there without a bounce", () => {
    assert.deepEqual(sheetSnapTarget(600, FAST, heights), { snap: "full", flick: false });
    assert.deepEqual(sheetSnapTarget(640, FAST, heights), { snap: "full", flick: false });
    assert.deepEqual(sheetSnapTarget(132, -FAST, heights), { snap: "peek", flick: false });
    assert.deepEqual(sheetSnapTarget(90, -FAST, heights), { snap: "peek", flick: false });
  });

  test("a release past an end goes to that end", () => {
    assert.deepEqual(sheetSnapTarget(-40, 0, heights), { snap: "peek", flick: false });
    assert.deepEqual(sheetSnapTarget(900, 0, heights), { snap: "full", flick: false });
  });

  test("a velocity that is not a number is a slow release", () => {
    assert.deepEqual(sheetSnapTarget(470, Number.NaN, heights), { snap: "full", flick: false });
  });

  test("squeezed heights all at the peek snap to the peek", () => {
    const squeezed = sheetHeights(80);
    assert.deepEqual(squeezed, { peek: 80, half: 80, full: 80 });
    assert.deepEqual(sheetSnapTarget(80, FAST, squeezed), { snap: "full", flick: false });
    assert.deepEqual(sheetSnapTarget(80, 0, squeezed), { snap: "peek", flick: false });
  });
});

test("the heights split the room between the dock and the clear top band", () => {
  assert.deepEqual(sheetHeights(601), { peek: SHEET_PEEK, half: 301, full: 601 });
  assert.deepEqual(sheetHeights(200), { peek: SHEET_PEEK, half: SHEET_PEEK, full: 200 });
});
