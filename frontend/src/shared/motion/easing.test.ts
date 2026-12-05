import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";

import { EASES, type Bezier } from "./easing.ts";

const INDEX_CSS = readFileSync(new URL("../../app/index.css", import.meta.url), "utf8");

/**
 * The CSS curve's y at x, found by bisecting the curve's parameter: an independent check of
 * the solver behind each `fn`.
 */
function cssCurveAt([x1, y1, x2, y2]: Bezier, x: number): number {
  const at = (p0: number, p1: number, s: number) =>
    3 * (1 - s) ** 2 * s * p0 + 3 * (1 - s) * s ** 2 * p1 + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (at(x1, x2, mid) < x) lo = mid;
    else hi = mid;
  }
  return at(y1, y2, (lo + hi) / 2);
}

describe("EASES", () => {
  for (const [name, ease] of Object.entries(EASES)) {
    test(`${name} starts at 0, ends at 1 and follows its CSS curve`, () => {
      assert.equal(ease.fn(0), 0);
      assert.equal(ease.fn(1), 1);
      assert.ok(Math.abs(ease.fn(0.5) - cssCurveAt(ease.bezier, 0.5)) < 1e-3);
    });

    test(`${name} has the same four numbers as ${ease.cssVar} in index.css`, () => {
      const declared = new RegExp(`${ease.cssVar}:\\s*cubic-bezier\\(([^)]*)\\)`).exec(INDEX_CSS);
      assert.ok(declared, `${ease.cssVar} is missing from index.css`);
      const [, numbers = ""] = declared;
      assert.deepEqual(numbers.split(",").map(Number), [...ease.bezier]);
    });
  }
});
