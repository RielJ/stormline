import { useEffect, useRef } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { PlanResponse } from "@/shared/api/types";
import { nextHourLocal } from "@/shared/lib/local-time";
import { DEFAULT_TRIP, useTripStore, type Submission } from "@/features/trip-form/trip-store";
import { tripFromSearch, tripToSearch } from "@/features/trip-form/url-trip";
import { addRecentTrip, parseRecentTrips, type RecentTrip } from "@/features/trip-history/history";

type RecentTripsState = {
  trips: RecentTrip[];
  add: (trip: RecentTrip) => void;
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

/**
 * The Recent trips entry a submission records, or null when it must not record: only a
 * successful user Trip plan enters history. A request with no plan (still planning, or
 * failed) and a demo session never do (spec: Product rules 9).
 */
export function recentTripFor({
  submitted,
  plan,
  now,
}: {
  submitted: Submission;
  plan: PlanResponse | undefined;
  now: number;
}): RecentTrip | null {
  if (!plan || submitted.demo) return null;
  const { request } = submitted;
  return {
    search: tripToSearch(request),
    label: `${request.origin.label} → ${request.destination.label}`,
    timeZone: plan.timezone,
    savedAt: now,
  };
}

/**
 * Saves the submitted Trip once its plan arrives. A failed request has no plan, so it never
 * records; re-planning the same Trip moves its entry to the top (`addRecentTrip`).
 */
export function useRecordRecentTrip(
  submitted: Submission | null,
  plan: PlanResponse | undefined,
): void {
  // Each submission records once.
  const recorded = useRef<number | null>(null);
  useEffect(() => {
    if (!submitted || recorded.current === submitted.id) return;
    const trip = recentTripFor({ submitted, plan, now: Date.now() });
    if (!trip) return;
    recorded.current = submitted.id;
    useRecentTripsStore.getState().add(trip);
  }, [submitted, plan]);
}

/**
 * Fills the committed Trip with a recent Trip: its saved inputs, every other input at its
 * default, departing at the origin's next full hour (the saved departure is likely in the
 * past). It never plans: Plan Trip does.
 */
export function replayRecentTrip(trip: RecentTrip): void {
  const inputs = tripFromSearch(trip.search);
  if (!inputs) return;
  useTripStore.getState().setTrip({
    ...DEFAULT_TRIP,
    ...inputs,
    departureLocal: nextHourLocal(trip.timeZone),
  });
}
