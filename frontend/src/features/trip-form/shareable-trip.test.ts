import assert from "node:assert/strict";
import { test } from "vitest";

import { shareableTrip } from "./shareable-trip.ts";
import { DEFAULT_TRIP, planRequestOf, type Submission, type TripInputs } from "./trip-store.ts";

const TRIP: TripInputs = {
  ...DEFAULT_TRIP,
  origin: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
  destination: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
  departureLocal: "2026-12-03T08:00",
  loadLb: 42_000,
};

function submission(demo: Submission["demo"] = null): Submission {
  const request = planRequestOf(TRIP);
  if (!request) throw new Error("TRIP is incomplete");
  return { id: 1, request, demo, live: false };
}

const PLANNED = {
  committed: TRIP,
  submitted: submission(),
  status: "planned",
  draftOpen: false,
} as const;

test("a successful user Trip plan matching the committed Trip is shareable", () => {
  assert.deepEqual(shareableTrip(PLANNED), PLANNED.submitted.request);
});

test("nothing is shareable before a submission", () => {
  assert.equal(shareableTrip({ ...PLANNED, submitted: null, status: "idle" }), null);
});

test("a demo session is never shareable", () => {
  assert.equal(shareableTrip({ ...PLANNED, submitted: submission("woodridge-denver") }), null);
});

test("an open editor draft hides sharing", () => {
  assert.equal(shareableTrip({ ...PLANNED, draftOpen: true }), null);
});

test("nothing is shareable while planning or after a failure", () => {
  assert.equal(shareableTrip({ ...PLANNED, status: "planning" }), null);
  assert.equal(shareableTrip({ ...PLANNED, status: "failed" }), null);
});

test("a committed Trip that differs from the planned one is not shareable", () => {
  assert.equal(shareableTrip({ ...PLANNED, committed: { ...TRIP, loadLb: 10_000 } }), null);
  assert.equal(shareableTrip({ ...PLANNED, committed: { ...TRIP, hosDrivenH: 2 } }), null);
  assert.equal(
    shareableTrip({
      ...PLANNED,
      committed: { ...TRIP, destination: { label: "Denver", lat: 39.7392, lon: -104.9903 } },
    }),
    null,
  );
  assert.equal(shareableTrip({ ...PLANNED, committed: { ...TRIP, loadLb: null } }), null);
});
