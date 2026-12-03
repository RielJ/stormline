// Runs with `pnpm --filter frontend test:unit` (plain `node --test`, see
// features/playback/playback-hour.test.ts for the import rules).
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { formatMilesWithoutForecast } from "./route-format.ts";

describe("formatMilesWithoutForecast", () => {
  test("states the Unknown miles as Level miles, to 0.1 mi", () => {
    assert.equal(formatMilesWithoutForecast(512.3), "512.3 mi without forecast");
    assert.equal(formatMilesWithoutForecast(1043.06), "1,043.1 mi without forecast");
  });

  test("keeps a small share visible instead of rounding it to 0", () => {
    assert.equal(formatMilesWithoutForecast(0.4), "0.4 mi without forecast");
  });
});
