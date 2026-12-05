import assert from "node:assert/strict";
import { describe, it } from "vitest";

import { checkMapPoint, checkPickPoint, type WaterProbeMap } from "./pick-point.ts";

/** A stand-in map that draws `water` east of `waterEastOf` and nothing elsewhere. */
function fakeMap(waterEastOf: number): { map: WaterProbeMap; probed: unknown[] } {
  const probed: unknown[] = [];
  const map = {
    project: ([lon, lat]: [number, number]) => ({ x: lon, y: lat }),
    queryRenderedFeatures: (point: { x: number; y: number }) => {
      probed.push(point);
      return point.x > waterEastOf ? [{ sourceLayer: "water" }] : [{ sourceLayer: "landcover" }];
    },
  } as unknown as WaterProbeMap;
  return { map, probed };
}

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

  describe("checkMapPoint", () => {
    it("probes the map where the point is drawn and rejects water there", () => {
      const { map, probed } = fakeMap(-87.5);
      assert.deepEqual(checkMapPoint(map, [-86.8, 43.8]), {
        ok: false,
        message: "That's water. Pick a point on land.",
      });
      assert.deepEqual(probed, [{ x: -86.8, y: 43.8 }]);
    });

    it("accepts land inside the supported area", () => {
      assert.deepEqual(checkMapPoint(fakeMap(-87.5).map, [-94, 40]), { ok: true });
    });

    it("rejects a point outside the supported area, as a click does", () => {
      assert.deepEqual(checkMapPoint(fakeMap(0).map, [-99.13, 19.43]), {
        ok: false,
        message: "Pick a point in the US or Canada.",
      });
    });
  });
});
