import { useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { IntervalMi, Place, PlanRequest, Scenario } from "@/shared/api/types";

/** Every wave 1 Trip input plus map selection. URL sync (ticket 08) mirrors the inputs. */
export type TripState = {
  origin: Place | null;
  destination: Place | null;
  /** Departure time in the origin's local time, "YYYY-MM-DDTHH:mm". */
  departureLocal: string | null;
  loadLb: number;
  intervalMi: IntervalMi;
  hos: boolean;
  scenario: Scenario;
  hoveredRouteId: string | null;
};

export type TripInputs = Omit<TripState, "hoveredRouteId">;

type TripActions = {
  /** Set any Trip inputs at once (a Demo preset sets several). */
  setTrip: (inputs: Partial<TripInputs>) => void;
  setHoveredRouteId: (routeId: string | null) => void;
};

export const DEFAULT_TRIP: TripInputs = {
  origin: null,
  destination: null,
  departureLocal: null,
  loadLb: 25_000,
  intervalMi: 25,
  hos: true,
  scenario: "live",
};

export const useTripStore = create<TripState & TripActions>()((set) => ({
  ...DEFAULT_TRIP,
  hoveredRouteId: null,
  setTrip: (inputs) => set(inputs),
  setHoveredRouteId: (hoveredRouteId) => set({ hoveredRouteId }),
}));

/** The POST /api/plan body for the current Trip, or null while it is incomplete. */
export function usePlanRequest(): PlanRequest | null {
  const { origin, destination, departureLocal, loadLb, intervalMi, hos, scenario } = useTripStore(
    useShallow((s) => ({
      origin: s.origin,
      destination: s.destination,
      departureLocal: s.departureLocal,
      loadLb: s.loadLb,
      intervalMi: s.intervalMi,
      hos: s.hos,
      scenario: s.scenario,
    })),
  );
  return useMemo(() => {
    if (!origin || !destination || !departureLocal) return null;
    return {
      origin,
      destination,
      departure_local: departureLocal,
      load_lb: loadLb,
      interval_mi: intervalMi,
      hos,
      scenario,
    };
  }, [origin, destination, departureLocal, loadLb, intervalMi, hos, scenario]);
}
