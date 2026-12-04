import { useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { IntervalMi, Place, PlanRequest, Scenario } from "@/shared/api/types";

/**
 * Every wave 1 Trip input; URL sync (ticket 08) mirrors them. Which Route is hovered or
 * selected lives in the Route focus (`features/routes/use-route-focus.ts`), which clears the
 * selection when the origin or destination changes.
 */
export type TripState = {
  origin: Place | null;
  destination: Place | null;
  /** Departure time in the origin's local time, "YYYY-MM-DDTHH:mm". */
  departureLocal: string | null;
  /** Pounds; null until the user enters one (there is no default load). */
  loadLb: number | null;
  intervalMi: IntervalMi;
  hos: boolean;
  /** Hours already driven in the current shift (0-11); 0 is a rested driver (ADR-0007). */
  hosDrivenH: number;
  /** Hours driven since the last Break (0-8, at most `hosDrivenH`). */
  hosSinceBreakH: number;
  scenario: Scenario;
};

export type TripInputs = TripState;

type TripActions = {
  /** Set any Trip inputs at once (a Demo preset sets several). */
  setTrip: (inputs: Partial<TripInputs>) => void;
};

export const DEFAULT_TRIP: TripInputs = {
  origin: null,
  destination: null,
  departureLocal: null,
  loadLb: null,
  intervalMi: 25,
  hos: true,
  hosDrivenH: 0,
  hosSinceBreakH: 0,
  scenario: "live",
};

export const useTripStore = create<TripState & TripActions>()((set) => ({
  ...DEFAULT_TRIP,
  setTrip: (inputs) => set(inputs),
}));

/** The POST /api/plan body for the current Trip, or null while it is incomplete. */
export function usePlanRequest(): PlanRequest | null {
  const {
    origin,
    destination,
    departureLocal,
    loadLb,
    intervalMi,
    hos,
    hosDrivenH,
    hosSinceBreakH,
    scenario,
  } = useTripStore(
    useShallow((s) => ({
      origin: s.origin,
      destination: s.destination,
      departureLocal: s.departureLocal,
      loadLb: s.loadLb,
      intervalMi: s.intervalMi,
      hos: s.hos,
      hosDrivenH: s.hosDrivenH,
      hosSinceBreakH: s.hosSinceBreakH,
      scenario: s.scenario,
    })),
  );
  return useMemo(() => {
    if (!origin || !destination || !departureLocal || loadLb === null) return null;
    return {
      origin,
      destination,
      departure_local: departureLocal,
      load_lb: loadLb,
      interval_mi: intervalMi,
      hos,
      hos_driven_h: hosDrivenH,
      hos_since_break_h: hosSinceBreakH,
      scenario,
    };
  }, [
    origin,
    destination,
    departureLocal,
    loadLb,
    intervalMi,
    hos,
    hosDrivenH,
    hosSinceBreakH,
    scenario,
  ]);
}
