import assert from "node:assert/strict";
import { beforeEach, test } from "vitest";

import { DEFAULT_TRIP, planRequestOf, useTripStore } from "@/features/trip-form/trip-store";
import { tripToSearch } from "@/features/trip-form/url-trip";
import type { RecentTrip } from "@/features/trip-history/history";
import { replayRecentTrip } from "@/features/trip-history/recent-trips-store";

const ORIGIN = { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 };
const DESTINATION = { label: "Denver, CO", lat: 39.7392, lon: -104.9903 };

function recentTrip(departureLocal: string): RecentTrip {
  const search = tripToSearch({
    origin: ORIGIN,
    destination: DESTINATION,
    departure_local: departureLocal,
    load_lb: 42_000,
    interval_mi: 25,
    hos: true,
    hos_driven_h: 0,
    hos_since_break_h: 0,
  });
  return {
    search,
    label: "Woodridge, IL → Denver, CO",
    timeZone: "America/Chicago",
    savedAt: Date.now(),
    status: "planned",
  };
}

beforeEach(() => {
  useTripStore.setState({ ...DEFAULT_TRIP, submitted: null, draft: null });
});

test("replaying a Recent trip keeps its saved Departure time, past or not", () => {
  for (const departure of ["2099-01-01T08:00", "2026-12-02T08:00"]) {
    replayRecentTrip(recentTrip(departure));
    assert.equal(useTripStore.getState().departureLocal, departure);
  }
});

test("a Departure time older than 30 days is filled in, not moved", () => {
  replayRecentTrip(recentTrip("2020-01-15T06:30"));
  assert.equal(useTripStore.getState().departureLocal, "2020-01-15T06:30");
});

test("replaying twice builds an identical plan request", () => {
  const trip = recentTrip("2026-12-02T08:00");
  replayRecentTrip(trip);
  const first = planRequestOf(useTripStore.getState());
  replayRecentTrip(trip);
  assert.deepEqual(planRequestOf(useTripStore.getState()), first);
  assert.equal(first?.departure_local, "2026-12-02T08:00");
});
