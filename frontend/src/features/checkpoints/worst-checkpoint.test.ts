// Unit tests run with `pnpm --filter frontend test:unit` (plain `node --test`); see the
// header of features/playback/playback-hour.test.ts for the import rules.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { nearbyRange, worstCheckpointIndex } from "./worst-checkpoint.ts";

const at = (...levels: string[]) => levels.map((risk_level) => ({ risk_level })) as never;

describe("worstCheckpointIndex", () => {
  test("is the first Checkpoint with the highest Risk level", () => {
    assert.equal(worstCheckpointIndex(at("low", "severe", "high", "severe")), 1);
  });

  test("ranks No Travel above Severe", () => {
    assert.equal(worstCheckpointIndex(at("severe", "no_travel", "low")), 1);
  });

  test("ranks Unknown below Low, so a gap never hides a graded Checkpoint", () => {
    assert.equal(worstCheckpointIndex(at("unknown", "low", "unknown")), 1);
  });

  test("is 0 when every Checkpoint is Unknown, and -1 with none", () => {
    assert.equal(worstCheckpointIndex(at("unknown", "unknown")), 0);
    assert.equal(worstCheckpointIndex([]), -1);
  });
});

describe("nearbyRange", () => {
  test("is 3 before and 3 after, clipped to the Route", () => {
    assert.deepEqual(nearbyRange(5, 20), { lo: 2, hi: 8 });
    assert.deepEqual(nearbyRange(1, 20), { lo: 0, hi: 4 });
    assert.deepEqual(nearbyRange(18, 20), { lo: 15, hi: 19 });
  });
});
