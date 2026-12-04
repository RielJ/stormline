import { useEffect, useRef } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { PlanRequest, PlanResponse } from "@/shared/api/types";
import { nextHourLocal } from "@/shared/lib/local-time";
import { DEFAULT_TRIP, useTripStore } from "@/features/trip-form/trip-store";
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
 * Saves the Trip once its plan arrives. A placeholder (the previous plan kept on screen
 * while a new one loads) is not a plan of this request, so it is skipped.
 */
export function useRecordRecentTrip(
  request: PlanRequest | null,
  plan: PlanResponse | undefined,
  isPlaceholderData: boolean,
): void {
  // Each plan records once, even if `request` gets a new identity later.
  const recorded = useRef<string | null>(null);
  useEffect(() => {
    if (!request || !plan || isPlaceholderData) return;
    if (recorded.current === plan.plan_id) return;
    recorded.current = plan.plan_id;
    useRecentTripsStore.getState().add({
      search: tripToSearch(request),
      label: `${request.origin.label} → ${request.destination.label}`,
      timeZone: plan.timezone,
      savedAt: Date.now(),
    });
  }, [request, plan, isPlaceholderData]);
}

/**
 * Plans a recent Trip again: its saved inputs, every other input at its default, departing
 * at the origin's next full hour (the saved departure is likely in the past).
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
