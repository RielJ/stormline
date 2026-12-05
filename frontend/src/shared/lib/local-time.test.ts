import assert from "node:assert/strict";
import { test } from "vitest";

import { formatPlannedAt, nextHourLocal, toLocalInput, wallClockInstant } from "./local-time.ts";

test("a Trip plan's time reads in the given zone with its abbreviation", () => {
  // 14:12Z on Thursday 2026-06-11 is 9:12 AM in Chicago's daylight time.
  const iso = "2026-06-11T14:12:30Z";
  assert.equal(
    formatPlannedAt(iso, { weekday: true, timeZone: "America/Chicago" }),
    "Thu 9:12 AM CDT",
  );
  assert.equal(
    formatPlannedAt(iso, { weekday: false, timeZone: "America/Chicago" }),
    "9:12 AM CDT",
  );
});

test("standard time, another weekday, and an offset in the input", () => {
  assert.equal(
    formatPlannedAt("2026-12-03T08:05:00-05:00", { weekday: true, timeZone: "America/Denver" }),
    "Thu 6:05 AM MST",
  );
  assert.equal(
    formatPlannedAt("2026-12-04T23:30:00Z", { weekday: true, timeZone: "America/Los_Angeles" }),
    "Fri 3:30 PM PST",
  );
});

test("a value that is not a date-time gives null", () => {
  assert.equal(formatPlannedAt("not a time", { weekday: true }), null);
});

test("the viewer's zone is the default", () => {
  const shown = formatPlannedAt("2026-06-11T14:12:30Z", { weekday: false });
  assert.match(shown ?? "", /^\d{1,2}:\d{2} [AP]M \S+$/);
});

test("a wall-clock string names the instant in its zone", () => {
  assert.equal(
    wallClockInstant("2026-12-03T08:00", "America/Chicago").toISOString(),
    "2026-12-03T14:00:00.000Z",
  );
  assert.equal(
    wallClockInstant("2026-06-11T08:00", "America/Chicago").toISOString(),
    "2026-06-11T13:00:00.000Z",
  );
  // The day the clocks go back: 1:30 AM happens twice; either instant reads back the same.
  assert.equal(
    toLocalInput(wallClockInstant("2026-11-01T01:30", "America/Denver"), "America/Denver"),
    "2026-11-01T01:30",
  );
});

test("the next full hour is a wall-clock string in the zone", () => {
  assert.equal(
    nextHourLocal("America/Chicago", new Date("2026-12-03T13:30:00Z")),
    "2026-12-03T08:00",
  );
});
