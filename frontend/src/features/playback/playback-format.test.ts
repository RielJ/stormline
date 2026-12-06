import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { unitsFor } from "@/shared/units/units-store";
import { dayClock, departureMs, formatHours, shortClock, truckWeather } from "./playback-format.ts";
import { testRoute } from "./test-route.ts";

/** ICU may put a narrow no-break space before AM/PM; compare with plain spaces. */
const plain = (text: string) => text.replace(/\s/g, " ");

/** test-route.ts departs at 14:00 UTC, 8 AM in Chicago, on Thursday 3 December 2026. */
const DEPART = Date.parse("2026-12-03T14:00:00Z");
const CHICAGO = "America/Chicago";

describe("departureMs", () => {
  test("is the origin Checkpoint's ETA", () => {
    assert.equal(departureMs(testRoute()), DEPART);
  });

  test("is 0 for a Route without Checkpoints", () => {
    assert.equal(departureMs(testRoute([])), 0);
  });
});

describe("shortClock", () => {
  test("drops :00 on the hour and keeps minutes otherwise", () => {
    assert.equal(plain(shortClock(DEPART, 4, CHICAGO)), "12 PM");
    assert.equal(plain(shortClock(DEPART, 4.5, CHICAGO)), "12:30 PM");
  });

  test("reads the wall clock in the given zone", () => {
    assert.equal(plain(shortClock(DEPART, 0, "UTC")), "2 PM");
  });
});

describe("dayClock", () => {
  test("weekday and time, with no comma", () => {
    assert.equal(plain(dayClock(DEPART, 10, CHICAGO)), "Thu 6 PM");
    assert.equal(plain(dayClock(DEPART, 16.25, CHICAGO)), "Fri 12:15 AM");
  });
});

describe("formatHours", () => {
  test("minutes, hours, or both", () => {
    assert.equal(formatHours(35 / 60), "35 min");
    assert.equal(formatHours(2 + 10 / 60), "2 h 10 min");
    assert.equal(formatHours(10), "10 h");
  });

  test("never negative", () => {
    assert.equal(formatHours(-1), "0 min");
  });
});

describe("truckWeather", () => {
  const checkpoints = testRoute([
    { mile: 0, etaH: 0, level: "high", wind: 38, snow: 0.3, rain: 0.05 },
    { mile: 10, etaH: 0.25, level: "low", wind: 12, rain: 0.06 },
    { mile: 20, etaH: 0.5, level: "unknown" },
  ]).checkpoints;
  const nth = (index: number) => {
    const checkpoint = checkpoints[index];
    assert.ok(checkpoint);
    return checkpoint;
  };
  const windy = nth(0);
  const wet = nth(1);
  const unknown = nth(2);

  test("wind always, snow and rain only above 0.05 in/hr", () => {
    const us = unitsFor("us");
    assert.deepEqual(truckWeather(windy, us), { wind: "38 mph", snow: "0.3 in/hr", rain: null });
    assert.deepEqual(truckWeather(wet, us), { wind: "12 mph", snow: null, rain: "0.06 in/hr" });
  });

  test("follows the Unit system", () => {
    assert.equal(truckWeather(windy, unitsFor("metric"))?.wind, "61 km/h");
  });

  test("an Unknown Checkpoint has no weather", () => {
    assert.equal(truckWeather(unknown, unitsFor("us")), null);
  });
});
