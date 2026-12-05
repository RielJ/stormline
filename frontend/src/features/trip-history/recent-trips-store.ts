import { useEffect, useRef } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { PlanResponse } from "@/shared/api/types";
import { DEFAULT_TRIP, useTripStore, type Submission } from "@/features/trip-form/trip-store";
import { tripFromSearch, tripToSearch } from "@/features/trip-form/url-trip";
import { pruneRecordings, recordPlan, searchKey } from "@/features/recorded-trip/trip-recordings";
import {
  addRecentTrip,
  parseRecentTrips,
  removeRecentTrip,
  tripKey,
  updateRecentTrip,
  type RecentTrip,
  type RecentTripStatus,
} from "@/features/trip-history/history";

type RecentTripsState = {
  trips: RecentTrip[];
  add: (trip: RecentTrip) => void;
  /** Changes a listed Trip's status (and zone) in place; a Trip no longer listed stays out. */
  update: (search: string, patch: Partial<Pick<RecentTrip, "status" | "timeZone">>) => void;
  remove: (search: string) => void;
  clear: () => void;
};

/** The valid Recent trips in whatever localStorage held. */
function storedTrips(persisted: unknown): RecentTrip[] {
  if (typeof persisted !== "object" || persisted === null || !("trips" in persisted)) return [];
  return parseRecentTrips(persisted.trips);
}

/**
 * Recent trips on this device (localStorage, never the server: ADR-0008). Stored data is
 * re-validated on load, so a hand-edited or older entry is dropped instead of crashing.
 */
export const useRecentTripsStore = create<RecentTripsState>()(
  persist(
    (set) => ({
      trips: [],
      add: (trip) => set((s) => ({ trips: addRecentTrip(s.trips, trip) })),
      update: (search, patch) => set((s) => ({ trips: updateRecentTrip(s.trips, search, patch) })),
      remove: (search) => set((s) => ({ trips: removeRecentTrip(s.trips, search) })),
      clear: () => set({ trips: [] }),
    }),
    {
      name: "recent-trips",
      version: 1,
      partialize: (s) => ({ trips: s.trips }),
      merge: (persisted, current) => ({
        ...current,
        trips: storedTrips(persisted),
      }),
    },
  ),
);

// Recorded Trips follow the list: one whose Recent trip was removed or dropped off is deleted.
// Every listed entry keeps its recording, whatever its status, so re-submitting a planned
// Trip (briefly unfinished again) still finds it.
useRecentTripsStore.subscribe((state, prev) => {
  if (state.trips === prev.trips) return;
  void pruneRecordings(new Set(state.trips.map((t) => searchKey(t.search))));
});

/**
 * The Recent trips entry a submission records as it is submitted, or null for a demo
 * session, which never records (spec: Product rules 9). It starts unfinished; its outcome
 * updates it (`useRecordRecentTrip`).
 */
export function recentTripFor({
  submitted,
  timeZone,
  now,
}: {
  submitted: Submission;
  /** The origin's zone if known (an earlier plan of the same Trip), else the browser's. */
  timeZone: string;
  now: number;
}): RecentTrip | null {
  if (submitted.demo) return null;
  const { request } = submitted;
  return {
    search: tripToSearch(request),
    label: `${request.origin.label} → ${request.destination.label}`,
    timeZone,
    savedAt: now,
    status: "unfinished",
  };
}

/** How the submission's planning ended, or null while it has not. */
export function recentTripOutcome(query: {
  hasPlan: boolean;
  isError: boolean;
}): Exclude<RecentTripStatus, "unfinished"> | null {
  if (query.hasPlan) return "planned";
  return query.isError ? "failed" : null;
}

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Records every user submission in Recent trips as it is submitted, then marks it planned
 * (with the origin's zone from the Trip plan) or failed. A submission left before either
 * stays unfinished. Re-submitting the same Trip moves its entry to the top
 * (`addRecentTrip`).
 */
export function useRecordRecentTrip(
  submitted: Submission | null,
  query: { data: PlanResponse | undefined; isError: boolean },
): void {
  // Each submission is added once.
  const added = useRef<number | null>(null);
  useEffect(() => {
    if (!submitted || added.current === submitted.id) return;
    added.current = submitted.id;
    const store = useRecentTripsStore.getState();
    const key = tripKey(tripToSearch(submitted.request));
    const known = store.trips.find((t) => tripKey(t.search) === key);
    const trip = recentTripFor({
      submitted,
      timeZone: known?.timeZone ?? browserTimeZone(),
      now: Date.now(),
    });
    if (trip) store.add(trip);
  }, [submitted]);

  // Each Trip plan of the user's own is saved as a Recorded Trip, so planning the same
  // request again replays it with no API call (features/recorded-trip).
  const plan = query.data;
  useEffect(() => {
    if (!submitted || submitted.demo || !plan) return;
    void recordPlan(submitted.request, plan);
  }, [submitted, plan]);

  const outcome = recentTripOutcome({ hasPlan: query.data !== undefined, isError: query.isError });
  const zone = query.data?.timezone;
  useEffect(() => {
    if (!submitted || submitted.demo || !outcome) return;
    useRecentTripsStore
      .getState()
      .update(
        tripToSearch(submitted.request),
        zone ? { status: outcome, timeZone: zone } : { status: outcome },
      );
  }, [submitted, outcome, zone]);
}

/**
 * Fills the committed Trip with a recent Trip: its saved inputs, every other input at its
 * default, departing at its saved Departure time, even a past one: replaying the same
 * inputs sends the same request. A time older than the allowed window shows the Departure
 * field's error and blocks Plan Trip; it is never moved. It never plans: Plan Trip does.
 */
export function replayRecentTrip(trip: RecentTrip): void {
  const inputs = tripFromSearch(trip.search);
  if (!inputs) return;
  useTripStore.getState().setTrip({ ...DEFAULT_TRIP, ...inputs });
}
