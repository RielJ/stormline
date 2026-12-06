import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { formatAvgRisk, formatDuration } from "@/features/routes/route-format";

describe("formatDuration", () => {
  test("hours and zero-padded minutes", () => {
    assert.equal(formatDuration(13 * 3600 + 34 * 60), "13 h 34 min");
    assert.equal(formatDuration(3600 + 60), "1 h 01 min");
  });

  test("under an hour shows minutes only", () => {
    assert.equal(formatDuration(45 * 60), "45 min");
    assert.equal(formatDuration(29), "0 min");
  });

  test("rounds to the nearest minute, carrying into the hour", () => {
    assert.equal(formatDuration(59 * 60 + 31), "1 h 00 min");
  });
});

describe("formatAvgRisk", () => {
  test("two decimals of the 0–4 Risk score", () => {
    assert.equal(formatAvgRisk(0.684), "0.68");
    assert.equal(formatAvgRisk(0), "0.00");
  });

  test("no known miles reads Unknown", () => {
    assert.equal(formatAvgRisk(null), "Unknown");
  });
});
