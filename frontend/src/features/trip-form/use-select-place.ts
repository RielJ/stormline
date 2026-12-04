import { useQueryClient } from "@tanstack/react-query";

import type { Place } from "@/shared/api/types";
import { nextHourLocal } from "@/shared/lib/local-time";
import { timeZoneQuery } from "@/features/geocoding/use-origin-time-zone";
import { useTripStore } from "@/features/trip-form/trip-store";

/**
 * Sets the Trip's origin or destination, from a search or from the map. A new origin with
 * no Departure time yet departs at the next full hour in the origin's zone.
 */
export function useSelectPlace() {
  const queryClient = useQueryClient();
  const setTrip = useTripStore((s) => s.setTrip);

  return async (field: "origin" | "destination", place: Place) => {
    if (field === "destination") {
      setTrip({ destination: place });
      return;
    }
    setTrip({ origin: place });
    if (useTripStore.getState().departureLocal !== null) return;
    try {
      const timeZone = await queryClient.fetchQuery(timeZoneQuery(place));
      const current = useTripStore.getState();
      if (current.origin === place && current.departureLocal === null) {
        setTrip({ departureLocal: nextHourLocal(timeZone) });
      }
    } catch {
      // The Departure time field asks for a time instead.
    }
  };
}
