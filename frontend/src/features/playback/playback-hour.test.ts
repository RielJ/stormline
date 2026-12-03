// Unit tests run with `pnpm --filter frontend test:unit`: plain `node --test` with Node 24's
// built-in type stripping, no test framework and no config. Node does not resolve the `@/`
// alias at runtime, so a test file and every module it imports at runtime must import
// values from relative siblings with the `.ts` extension (`./playback-hour.ts`). `@/` is
// fine for `import type`, which Node erases. Only erasable TypeScript works (no enums,
// namespaces or parameter properties), and test files end in `.test.ts`.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { clampHour, MAX_SLIDER_HOUR, stepHour, wholeHour } from "./playback-hour.ts";

describe("clampHour", () => {
  test("keeps fractional hours inside 0..48", () => {
    assert.equal(clampHour(12.75), 12.75);
    assert.equal(clampHour(0), 0);
    assert.equal(clampHour(MAX_SLIDER_HOUR), 48);
  });

  test("clamps hours outside 0..48 to the nearest end", () => {
    assert.equal(clampHour(-3.2), 0);
    assert.equal(clampHour(48.5), 48);
    assert.equal(clampHour(Infinity), 0);
  });

  test("treats a non-number as hour 0", () => {
    assert.equal(clampHour(Number.NaN), 0);
  });
});

describe("wholeHour", () => {
  test("floors a fractional hour to the Slider hour it falls in", () => {
    assert.equal(wholeHour(12.99), 12);
    assert.equal(wholeHour(7), 7);
  });

  test("clamps before flooring", () => {
    assert.equal(wholeHour(-0.5), 0);
    assert.equal(wholeHour(60), 48);
  });
});

describe("stepHour", () => {
  test("steps by whole hours from the hour shown", () => {
    assert.equal(stepHour(12.6, 1), 13);
    assert.equal(stepHour(12.6, -1), 11);
  });

  test("stops at both ends", () => {
    assert.equal(stepHour(47.5, 3), 48);
    assert.equal(stepHour(0.4, -1), 0);
  });
});
