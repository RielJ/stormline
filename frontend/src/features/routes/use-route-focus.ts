import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { usePlaybackStore } from "@/features/playback/playback-store";
import {
  createRouteFocusStore,
  drivenRouteId,
  routeCard,
  routeFocus,
  viewedRoute,
  type PlaybackView,
  type RouteCard,
  type RouteFocus,
} from "@/features/routes/route-focus";
import { useTripStore } from "@/features/trip-form/trip-store";

/** Hover previews (the Route summary) run only on a device with a fine hovering pointer. */
export const HOVER_PREVIEW_QUERY = "(hover: hover) and (pointer: fine)";

/**
 * The one Route focus store. Views write intents (`hover`, `leave`, `select`, …) and read the
 * answers through the hooks below; the driven Route comes from the playback store.
 */
export const routeFocusStore = createRouteFocusStore(() => usePlaybackStore.getState(), {
  canPreview: () => typeof window !== "undefined" && window.matchMedia(HOVER_PREVIEW_QUERY).matches,
});

// A new origin or destination is a new Trip: back to the Recommended route.
useTripStore.subscribe((trip, prev) => {
  if (trip.origin !== prev.origin || trip.destination !== prev.destination) {
    routeFocusStore.clearSelection();
  }
});

const playbackView = (s: PlaybackView): PlaybackView => ({
  phase: s.phase,
  mode: s.mode,
  routeId: s.routeId,
});

/** The Route a Drive follows, or null. */
export function useDrivenRouteId(): string | null {
  return usePlaybackStore((s) => drivenRouteId(s));
}

/** Every Route's answer: its emphasis on the map, and whether its lane dims or is pressed. */
export function useRouteFocus(plan: PlanResponse): ReadonlyMap<string, RouteFocus>;
export function useRouteFocus(
  plan: PlanResponse | undefined,
): ReadonlyMap<string, RouteFocus> | undefined;
export function useRouteFocus(
  plan: PlanResponse | undefined,
): ReadonlyMap<string, RouteFocus> | undefined {
  const hoveredId = useStore(routeFocusStore, (s) => s.hovered?.routeId ?? null);
  const selectedId = useStore(routeFocusStore, (s) => s.selectedId);
  const drivenId = useDrivenRouteId();
  return useMemo(
    () => (plan ? routeFocus(plan, { hoveredId, selectedId, drivenId }) : undefined),
    [plan, hoveredId, selectedId, drivenId],
  );
}

/**
 * The Route the cards, lanes and Drive show: the selected one while the plan has it, else
 * the Recommended route (v6 `viewed`).
 */
export function useViewedRoute(plan: PlanResponse): { route: PlanRoute; index: number } {
  const selectedId = useStore(routeFocusStore, (s) => s.selectedId);
  return useMemo(() => viewedRoute(plan, selectedId), [plan, selectedId]);
}

/** The summary card to draw, or null (none during a Drive). */
export function useRouteCard(plan: PlanResponse): RouteCard | null {
  const card = useStore(routeFocusStore, (s) => s.card);
  const playback = usePlaybackStore(useShallow(playbackView));
  return useMemo(() => routeCard(plan, card, playback), [plan, card, playback]);
}

/** A new plan moves or removes the hovered Route: drop its highlight and card. */
export function useDropRouteHoverOn(plan: PlanResponse | undefined): void {
  useEffect(() => {
    routeFocusStore.dropHover();
  }, [plan]);
}
