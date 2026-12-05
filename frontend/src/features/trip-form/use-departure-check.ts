import { useOriginTimeZone } from "@/features/geocoding/use-origin-time-zone";
import { checkDeparture, departureWindow } from "@/features/trip-form/departure-window";
import { useNow } from "@/features/trip-form/use-now";
import type { TripInputs } from "@/features/trip-form/trip-store";

/**
 * False when the Trip's Departure time is outside the allowed window (30 days back through
 * 7 ahead), so Plan Trip stays off. True while the time or the origin's zone is unknown;
 * the server checks the window too.
 */
export function useDepartureInRange(trip: Pick<TripInputs, "origin" | "departureLocal">): boolean {
  const timeZone = useOriginTimeZone(trip.origin);
  const now = useNow();
  if (!timeZone || !trip.departureLocal) return true;
  return checkDeparture(trip.departureLocal, departureWindow({ now, timeZone })).kind === "ok";
}
