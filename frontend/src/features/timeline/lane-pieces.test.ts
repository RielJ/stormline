// Unit tests run with `pnpm --filter frontend test:unit` (plain `node --test`); see the
// header of features/playback/playback-hour.test.ts for the import rules.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { driveSpans, hourTicks, lanePieces, midnights, nightSpans } from "./lane-pieces.ts";

describe("driveSpans", () => {
  test("is the whole trip without Rest stops", () => {
    assert.deepEqual(driveSpans([], 12), [{ h0: 0, h1: 12 }]);
  });

  test("leaves out every Rest stop", () => {
    assert.deepEqual(
      driveSpans(
        [
          { startH: 8, endH: 8.5 },
          { startH: 11, endH: 21 },
        ],
        30,
      ),
      [
        { h0: 0, h1: 8 },
        { h0: 8.5, h1: 11 },
        { h0: 21, h1: 30 },
      ],
    );
  });
});

describe("lanePieces", () => {
  test("each Checkpoint owns the hours halfway to its neighbours, merged by level", () => {
    const pieces = lanePieces(
      [
        { etaH: 0, level: "low" },
        { etaH: 2, level: "low" },
        { etaH: 4, level: "high" },
        { etaH: 6, level: "low" },
      ],
      [],
      6,
    );
    assert.deepEqual(pieces, [
      { level: "low", h0: 0, h1: 3 },
      { level: "high", h0: 3, h1: 5 },
      { level: "low", h0: 5, h1: 6 },
    ]);
  });

  test("a Rest stop leaves a gap in the lane", () => {
    const pieces = lanePieces(
      [
        { etaH: 0, level: "moderate" },
        { etaH: 10, level: "moderate" },
      ],
      [{ startH: 4, endH: 6 }],
      10,
    );
    assert.deepEqual(pieces, [
      { level: "moderate", h0: 0, h1: 4 },
      { level: "moderate", h0: 6, h1: 10 },
    ]);
  });

  test("clips the lane at 48 h and drops pieces that start after it", () => {
    const pieces = lanePieces(
      [
        { etaH: 0, level: "low" },
        { etaH: 40, level: "severe" },
        { etaH: 60, level: "high" },
        { etaH: 70, level: "high" },
      ],
      [],
      70,
    );
    assert.deepEqual(pieces, [
      { level: "low", h0: 0, h1: 20 },
      { level: "severe", h0: 20, h1: 48 },
    ]);
  });
});

describe("nightSpans", () => {
  test("shades 18:00 to 06:00 local time for an 08:00 departure", () => {
    assert.deepEqual(nightSpans(8), [
      { h0: 10, h1: 22 },
      { h0: 34, h1: 46 },
    ]);
  });

  test("clips the night the trip departs in", () => {
    assert.deepEqual(nightSpans(22), [
      { h0: 0, h1: 8 },
      { h0: 20, h1: 32 },
      { h0: 44, h1: 48 },
    ]);
  });
});

describe("midnights and hourTicks", () => {
  test("midnights after an 08:00 departure fall at 16 h and 40 h", () => {
    assert.deepEqual(midnights(8), [16, 40]);
  });

  test("labels every 6th hour except near a midnight", () => {
    const ticks = hourTicks([16, 40]);
    assert.equal(ticks.length, 49);
    const labelled = ticks.filter((t) => t.label).map((t) => t.h);
    assert.deepEqual(labelled, [0, 6, 12, 24, 30, 36, 48]);
    assert.equal(ticks[18]?.major, true);
    assert.equal(ticks[18]?.label, false);
    assert.equal(ticks[1]?.major, false);
  });
});
