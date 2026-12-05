import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { checkDeparture, departureWindow, MAX_DAYS_BACK } from "./departure-window.ts";

const NOW = new Date("2026-12-03T18:00:00Z");
const ZONE = "UTC";
const DAY_MS = 24 * 60 * 60 * 1000;

const range = departureWindow({ now: NOW, timeZone: ZONE });
const at = (days: number) => new Date(NOW.getTime() + days * DAY_MS).toISOString().slice(0, 16);

describe("departureWindow", () => {
  test("runs from 30 days back to 7 days ahead", () => {
    assert.equal(MAX_DAYS_BACK, 30);
    assert.equal(range.earliest, "2026-11-03T18:00");
    assert.equal(range.latest, "2026-12-10T18:00");
  });
});

describe("checkDeparture", () => {
  test("allows now, a past time 29 days back and 7 days ahead", () => {
    assert.equal(checkDeparture(at(0), range).kind, "ok");
    assert.equal(checkDeparture(at(-29), range).kind, "ok");
    assert.equal(checkDeparture(at(-30), range).kind, "ok");
    assert.equal(checkDeparture(at(7), range).kind, "ok");
  });

  test("rejects 31 days back with the backend's message", () => {
    const check = checkDeparture(at(-31), range);
    assert.equal(check.kind, "past");
    assert.ok("message" in check);
    assert.match(
      check.message,
      /^Departure time is more than 30 days ago\. Pick a time no earlier than Tue, Nov 3, 6:00 PM\.$/,
    );
  });

  test("rejects more than 7 days ahead", () => {
    assert.equal(checkDeparture(at(8), range).kind, "too-late");
  });
});
