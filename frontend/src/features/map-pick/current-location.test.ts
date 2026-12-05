import assert from "node:assert/strict";
import { describe, it } from "vitest";

import { accuracyLabel, locate, type Geolocator } from "./current-location.ts";

type Outcome =
  | { coords: { latitude: number; longitude: number; accuracy: number } }
  | { code: number };

/** A fake `navigator.geolocation` that answers once with `outcome` and counts its calls. */
function fakeGeolocation(outcome: Outcome): Geolocator & { calls: number } {
  const fake = {
    calls: 0,
    getCurrentPosition: (
      success: (position: GeolocationPosition) => void,
      error?: ((error: GeolocationPositionError) => void) | null,
    ) => {
      fake.calls += 1;
      if ("coords" in outcome) {
        success({
          coords: { ...outcome.coords },
          timestamp: 0,
        } as unknown as GeolocationPosition);
      } else {
        error?.({ code: outcome.code, message: "" } as unknown as GeolocationPositionError);
      }
    },
  };
  return fake;
}

describe("locate", () => {
  it("asks once and gives the position with its accuracy", async () => {
    const geo = fakeGeolocation({ coords: { latitude: 41.75, longitude: -88.05, accuracy: 40 } });
    assert.deepEqual(await locate(geo), {
      kind: "located",
      position: [-88.05, 41.75],
      accuracyM: 40,
    });
    assert.equal(geo.calls, 1);
  });

  it("reports a denial, a timeout and an unavailable position", async () => {
    assert.equal((await locate(fakeGeolocation({ code: 1 }))).kind, "denied");
    assert.equal((await locate(fakeGeolocation({ code: 2 }))).kind, "unavailable");
    assert.equal((await locate(fakeGeolocation({ code: 3 }))).kind, "timeout");
  });

  it("reports unavailable without a geolocation API or a usable position", async () => {
    assert.equal((await locate(undefined)).kind, "unavailable");
    const nan = fakeGeolocation({ coords: { latitude: Number.NaN, longitude: 1, accuracy: 5 } });
    assert.equal((await locate(nan)).kind, "unavailable");
  });
});

describe("accuracyLabel", () => {
  it("reads in the global units", () => {
    assert.equal(accuracyLabel(40, "metric"), "±40 m");
    assert.equal(accuracyLabel(40, "us"), "±130 ft");
    assert.equal(accuracyLabel(1500, "metric"), "±1,500 m");
  });
});
