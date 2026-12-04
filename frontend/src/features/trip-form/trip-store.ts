import { useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type {
  IntervalMi,
  Place,
  PlanRequest,
  PlanResponse,
  PlanRoute,
  Scenario,
} from "@/shared/api/types";

/** Every wave 1 Trip input plus map selection. URL sync (ticket 08) mirrors the inputs. */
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
  hoveredRouteId: string | null;
  /**
   * The Route chosen in the Recommendation card or the lanes (v6 `viewed`), kept as an id even
   * when it is the Recommended route, so a re-plan that changes the ranking keeps showing it.
   * Null, or an id the plan lacks: the Recommended route. A new origin or destination clears it.
   */
  selectedRouteId: string | null;
};

export type TripInputs = Omit<TripState, "hoveredRouteId" | "selectedRouteId">;

type TripActions = {
  /** Set any Trip inputs at once (a Demo preset sets several). */
  setTrip: (inputs: Partial<TripInputs>) => void;
  setHoveredRouteId: (routeId: string | null) => void;
  setSelectedRouteId: (routeId: string | null) => void;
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
  hoveredRouteId: null,
  selectedRouteId: null,
  setTrip: (inputs) =>
    set((state) => {
      const tripChanged =
        ("origin" in inputs && inputs.origin !== state.origin) ||
        ("destination" in inputs && inputs.destination !== state.destination);
      return tripChanged ? { ...inputs, selectedRouteId: null } : inputs;
    }),
  setHoveredRouteId: (hoveredRouteId) => set({ hoveredRouteId }),
  setSelectedRouteId: (selectedRouteId) => set({ selectedRouteId }),
}));

/**
 * The Route the cards, lanes and Drive show: the selected one while the plan has it, else
 * the Recommended route (v6 `viewed`).
 */
export function useViewedRoute(plan: PlanResponse): { route: PlanRoute; index: number } {
  const selectedId = useTripStore((s) => s.selectedRouteId);
  return viewedRoute(plan, selectedId);
}

export function viewedRoute(
  plan: PlanResponse,
  selectedId: string | null,
): { route: PlanRoute; index: number } {
  const find = (id: string | null) => plan.routes.findIndex((r) => r.id === id);
  let index = find(selectedId);
  if (index < 0) index = Math.max(0, find(plan.recommendation.route_id));
  const route = plan.routes[index];
  if (!route) throw new Error("A Trip plan has at least one Route");
  return { route, index };
}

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
