// Unit tests run with `pnpm --filter frontend test:unit` (plain `node --test`); see the
// header of features/playback/playback-hour.test.ts for the import rules.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { describePlanError } from "./plan-error.ts";

const apiError = (code: string, message: string, field: string | null = null) =>
  Object.assign(new Error(message), { name: "ApiRequestError", code, field });

describe("describePlanError", () => {
  test("no_route asks to change a place and keeps TomTom's text as a detail", () => {
    const d = describePlanError(
      apiError("no_route", "TomTom: MAP_MATCHING_FAILURE: Origin 41.2,-87.9"),
    );
    assert.equal(d.title, "No truck route between these places");
    assert.deepEqual(d.actions, ["origin", "destination"]);
    assert.equal(d.detail, "TomTom: MAP_MATCHING_FAILURE: Origin 41.2,-87.9");
    assert.doesNotMatch(d.body, /MAP_MATCHING/);
  });

  test("a routing outage offers a retry, not a Trip change", () => {
    const d = describePlanError(apiError("routing_failed", "TomTom routing failed (HTTP 500)."));
    assert.equal(d.title, "The routing service did not answer");
    assert.deepEqual(d.actions, ["retry"]);
    assert.equal(d.detail, "TomTom routing failed (HTTP 500).");
  });

  test("an invalid Trip shows the server's message, which is written for the user", () => {
    const message = "Departure time is in the past. Pick a time between now and Thu 6:00 AM.";
    const d = describePlanError(apiError("invalid_trip", message, "departure_local"));
    assert.equal(d.title, "Check the Trip");
    assert.equal(d.body, message);
    assert.deepEqual(d.actions, []);
    assert.equal(d.detail, null);
  });

  test("an invalid origin or destination offers to change that place", () => {
    const d = describePlanError(apiError("invalid_trip", "Paris is outside…", "destination"));
    assert.deepEqual(d.actions, ["destination"]);
  });

  test("rate limiting asks to wait and retry", () => {
    const d = describePlanError(apiError("rate_limited", "Too many requests."));
    assert.equal(d.title, "Too many requests");
    assert.deepEqual(d.actions, ["retry"]);
  });

  test("a network failure (no API body) says the server is unreachable", () => {
    const d = describePlanError(new TypeError("Failed to fetch"));
    assert.equal(d.title, "Cannot reach the server");
    assert.deepEqual(d.actions, ["retry"]);
    assert.equal(d.detail, "Failed to fetch");
  });

  test("an unknown code falls back to a generic retry", () => {
    const d = describePlanError(apiError("request_failed", "HTTP 500."));
    assert.equal(d.title, "Could not plan this trip");
    assert.deepEqual(d.actions, ["retry"]);
  });
});
