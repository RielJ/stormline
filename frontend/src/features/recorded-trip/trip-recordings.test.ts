import assert from "node:assert/strict";
import { test } from "vitest";

import type { PlanRequest } from "@/shared/api/types";
import { tripToSearch } from "@/features/trip-form/url-trip";
import { findRecording, recordingKey, searchKey } from "@/features/recorded-trip/trip-recordings";

const REQUEST: PlanRequest = {
  origin: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
  destination: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
  departure_local: "2026-12-03T08:00",
  load_lb: 42_000,
  interval_mi: 25,
  hos: true,
  hos_driven_h: 0,
  hos_since_break_h: 0,
};

test("a Recent trip's saved search finds the recording of the request it planned", () => {
  assert.equal(searchKey(tripToSearch(REQUEST)), recordingKey(REQUEST));
  // Parameter order does not matter.
  const reordered = new URLSearchParams(tripToSearch(REQUEST));
  const reversed = new URLSearchParams([...reordered.entries()].reverse()).toString();
  assert.equal(searchKey(reversed), recordingKey(REQUEST));
});

test("another Departure time is another recording", () => {
  const later = { ...REQUEST, departure_local: "2026-12-03T09:00" };
  assert.notEqual(recordingKey(later), recordingKey(REQUEST));
});

test("without IndexedDB nothing is recorded, so the Trip plans live", async () => {
  assert.equal(await findRecording(REQUEST), null);
});
