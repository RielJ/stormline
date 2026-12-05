import type { QueryClient } from "@tanstack/react-query";

import { PLAN_QUERY_ROOT } from "@/shared/api/plan-query";
import { usePickStore } from "@/features/map-pick/pick-store";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { routeFocusStore } from "@/features/routes/use-route-focus";
import { useTripStore } from "@/features/trip-form/trip-store";

/**
 * Back to the empty start, inside the planner: every Trip input at its default, no
 * submitted Trip, recovery copy or draft, no cached Trip plan, no playback and a bare URL.
 * It asks the editor for Describe mode (`requestedMode`). Global settings (units) are not
 * Trip inputs and stay.
 */
export function resetTrip({ queryClient }: { queryClient: QueryClient }): void {
  usePlaybackStore.getState().reset();
  usePickStore.getState().stop();
  useTripStore.getState().resetSession();
  queryClient.removeQueries({ queryKey: PLAN_QUERY_ROOT });
  routeFocusStore.clearSelection();
  routeFocusStore.dropHover();
  const { pathname, hash } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${hash}`);
}
