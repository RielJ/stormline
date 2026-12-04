import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkPickPoint } from "./pick-point.ts";

describe("checkPickPoint", () => {
  it("accepts land in the continental US and Canada", () => {
    assert.deepEqual(checkPickPoint({ lat: 38.84, lon: -97.61, onWater: false }), { ok: true });
    assert.deepEqual(checkPickPoint({ lat: 51.05, lon: -114.07, onWater: false }), { ok: true });
  });

  it("accepts Alaska and Hawaii", () => {
    assert.equal(checkPickPoint({ lat: 61.22, lon: -149.9, onWater: false }).ok, true);
    assert.equal(checkPickPoint({ lat: 21.31, lon: -157.86, onWater: false }).ok, true);
  });

  it("rejects points far outside the US and Canada before any request", () => {
    const paris = checkPickPoint({ lat: 48.85, lon: 2.35, onWater: false });
    assert.deepEqual(paris, { ok: false, message: "Pick a point in the US or Canada." });
    assert.equal(checkPickPoint({ lat: 19.43, lon: -99.13, onWater: false }).ok, false); // Mexico City
  });

  it("rejects water, which no truck can start from", () => {
    assert.deepEqual(checkPickPoint({ lat: 43.6, lon: -87.0, onWater: true }), {
      ok: false,
      message: "That's water. Pick a point on land.",
    });
  });
});
