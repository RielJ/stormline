import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { ForecastMeta } from "@/shared/api/types";

import {
  coverageLine,
  forecastSummary,
  isStale,
  providerLine,
  updateAge,
} from "./forecast-summary.ts";

const NOW = new Date("2026-12-03T15:24:00Z");

const FORECAST: ForecastMeta = {
  planned_at: "2026-12-03T15:12:00Z",
  providers: ["NWS", "Open-Meteo"],
  updated_at: "2026-12-03T15:12:00Z",
  stale_at: "2026-12-03T16:12:00Z",
  coverage: 0.96,
  replay: false,
};

describe("providerLine", () => {
  test("joins providers in the given order", () => {
    assert.equal(providerLine(["NWS", "Open-Meteo"]), "NWS + Open-Meteo");
    assert.equal(providerLine(["Open-Meteo"]), "Open-Meteo");
  });

  test("is null without providers", () => {
    assert.equal(providerLine([]), null);
  });
});

describe("updateAge", () => {
  const at = (iso: string | null) => updateAge({ now: NOW, updatedAt: iso });

  test("reads under a minute as just now, also for a time ahead of now", () => {
    assert.equal(at("2026-12-03T15:23:30Z"), "updated just now");
    assert.equal(at("2026-12-03T15:30:00Z"), "updated just now");
  });

  test("counts whole minutes under an hour", () => {
    assert.equal(at("2026-12-03T15:23:00Z"), "updated 1 min ago");
    assert.equal(at("2026-12-03T15:12:00Z"), "updated 12 min ago");
    assert.equal(at("2026-12-03T14:24:01Z"), "updated 59 min ago");
  });

  test("counts whole hours from an hour on", () => {
    assert.equal(at("2026-12-03T14:24:00Z"), "updated 1 hr ago");
    assert.equal(at("2026-12-03T12:00:00Z"), "updated 3 hr ago");
  });

  test("is null without an update time or with a bad one", () => {
    assert.equal(at(null), null);
    assert.equal(at("not a time"), null);
  });
});

describe("coverageLine", () => {
  test("rounds to the nearest percent", () => {
    assert.equal(coverageLine(0.96), "96% coverage");
    assert.equal(coverageLine(0.955), "96% coverage");
    assert.equal(coverageLine(0.954), "95% coverage");
    assert.equal(coverageLine(1), "100% coverage");
    assert.equal(coverageLine(0), "0% coverage");
  });

  test("never rounds a partial share to 100% or 0%", () => {
    assert.equal(coverageLine(0.998), "99% coverage");
    assert.equal(coverageLine(0.002), "1% coverage");
  });

  test("clamps values outside 0 to 1", () => {
    assert.equal(coverageLine(1.2), "100% coverage");
    assert.equal(coverageLine(-0.1), "0% coverage");
  });
});

describe("isStale", () => {
  test("is false before stale_at and true from it on", () => {
    assert.equal(isStale(new Date("2026-12-03T16:11:59Z"), FORECAST.stale_at), false);
    assert.equal(isStale(new Date("2026-12-03T16:12:00Z"), FORECAST.stale_at), true);
    assert.equal(isStale(new Date("2026-12-03T18:00:00Z"), FORECAST.stale_at), true);
  });

  test("is false when stale_at is null", () => {
    assert.equal(isStale(NOW, null), false);
  });
});

describe("forecastSummary", () => {
  test("lists providers, update age, coverage and the planned time", () => {
    const summary = forecastSummary({ forecast: FORECAST, now: NOW, timeZone: "America/Chicago" });
    assert.equal(summary.kind, "known");
    assert.equal(
      summary.full,
      "Forecast: NWS + Open-Meteo · updated 12 min ago · 96% coverage · planned 9:12 AM CST",
    );
    assert.equal(summary.line, "Forecast: NWS + Open-Meteo");
    assert.equal(summary.stale, false);
  });

  test("marks the line out of date once stale", () => {
    const later = new Date("2026-12-03T16:30:00Z");
    const summary = forecastSummary({ forecast: FORECAST, now: later, timeZone: "UTC" });
    assert.equal(summary.stale, true);
    assert.equal(summary.line, "Forecast: NWS + Open-Meteo · out of date");
    assert.deepEqual(summary.parts.slice(1, 3), ["updated 1 hr ago", "96% coverage"]);
  });

  test("shows Replay for past weather and is never stale, even past stale_at", () => {
    const later = new Date("2026-12-04T16:30:00Z");
    const summary = forecastSummary({
      forecast: { ...FORECAST, replay: true },
      now: later,
      timeZone: "UTC",
    });
    assert.equal(summary.kind, "replay");
    assert.equal(summary.line, "Replay · past weather");
    assert.equal(summary.stale, false);
    assert.ok(!summary.full.includes("updated"));
  });

  test("says weather is unavailable without providers, and is never stale", () => {
    const summary = forecastSummary({
      forecast: { ...FORECAST, providers: [], updated_at: null, stale_at: null, coverage: 0 },
      now: NOW,
      timeZone: "America/Chicago",
    });
    assert.equal(summary.kind, "unavailable");
    assert.equal(summary.line, "Weather unavailable");
    assert.equal(summary.full, "Weather unavailable · planned 9:12 AM CST");
    assert.equal(summary.stale, false);
  });
});
