import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { fadeRgba, mixNumber, mixRgba, staggeredProgress, type Rgba } from "./accessor-tween.ts";

const GRAY: Rgba = [100, 116, 139, 200];
const BLUE: Rgba = [37, 99, 235, 255];

describe("mixing accessor values", () => {
  test("the start and end values come back exactly", () => {
    assert.deepEqual(mixRgba({ from: GRAY, to: BLUE, t: 0 }), GRAY);
    assert.deepEqual(mixRgba({ from: GRAY, to: BLUE, t: 1 }), BLUE);
    assert.equal(mixNumber({ from: 4, to: 6, t: 0 }), 4);
    assert.equal(mixNumber({ from: 4, to: 6, t: 1 }), 6);
  });

  test("progress outside 0 to 1 is clamped to the end values", () => {
    assert.deepEqual(mixRgba({ from: GRAY, to: BLUE, t: -0.5 }), GRAY);
    assert.deepEqual(mixRgba({ from: GRAY, to: BLUE, t: 1.5 }), BLUE);
    assert.equal(mixNumber({ from: 4, to: 6, t: 2 }), 6);
  });

  test("halfway is between both values, in whole colour channels", () => {
    assert.deepEqual(
      mixRgba({ from: [0, 0, 0, 0], to: [255, 100, 11, 255], t: 0.5 }),
      [128, 50, 6, 128],
    );
    assert.equal(mixNumber({ from: 4, to: 6, t: 0.5 }), 5);
  });

  test("a fade scales only the alpha", () => {
    assert.deepEqual(fadeRgba({ color: BLUE, t: 0 }), [37, 99, 235, 0]);
    assert.deepEqual(fadeRgba({ color: BLUE, t: 1 }), BLUE);
  });
});

describe("staggered progress", () => {
  test("nothing has started at 0 and everything has finished at 1", () => {
    for (const share of [0, 0.3, 1]) {
      assert.equal(staggeredProgress({ progress: 0, share, span: 0.3 }), 0);
      assert.equal(staggeredProgress({ progress: 1, share, span: 0.3 }), 1);
    }
  });

  test("an earlier share is never behind a later one", () => {
    for (const progress of [0.1, 0.4, 0.7, 0.9]) {
      const early = staggeredProgress({ progress, share: 0.1, span: 0.3 });
      const late = staggeredProgress({ progress, share: 0.8, span: 0.3 });
      assert.ok(early >= late, `at ${progress}: ${early} < ${late}`);
    }
  });
});
