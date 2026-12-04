import { useMapPickStore } from "@/features/map-pick/map-pick-store";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { DEFAULT_TRIP, useTripStore } from "@/features/trip-form/trip-store";

/**
 * Back to the empty start: every Trip input at its default, no plan, no playback and a
 * bare URL. Global settings (units) are not Trip inputs and stay.
 */
export function resetTrip(): void {
  usePlaybackStore.getState().reset();
  useMapPickStore.getState().stop();
  const trip = useTripStore.getState();
  trip.setTrip(DEFAULT_TRIP);
  trip.setHoveredRouteId(null);
  trip.setSelectedRouteId(null);
  const { pathname, hash } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${hash}`);
}
