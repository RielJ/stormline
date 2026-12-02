import { useId } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { Label } from "@/shared/ui/label";
import { nextHourLocal } from "@/shared/lib/local-time";
import type { Place } from "@/shared/api/types";
import { PlacePicker } from "@/features/geocoding/place-picker";
import { timeZoneQuery } from "@/features/geocoding/use-origin-time-zone";
import { useTripStore } from "@/features/trip-form/trip-store";

/** Origin and destination, each picked from place suggestions in the US and Canada. */
export function OriginDestination() {
  const id = useId();
  const origin = useTripStore((s) => s.origin);
  const destination = useTripStore((s) => s.destination);
  const setTrip = useTripStore((s) => s.setTrip);
  const queryClient = useQueryClient();

  const selectOrigin = async (place: Place) => {
    setTrip({ origin: place });
    // A new Trip departs at the next full hour in the origin's zone by default.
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

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-origin`}>Origin</Label>
        <PlacePicker
          id={`${id}-origin`}
          value={origin}
          placeholder="Search a city or address"
          onSelect={(place) => void selectOrigin(place)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-destination`}>Destination</Label>
        <PlacePicker
          id={`${id}-destination`}
          value={destination}
          placeholder="Search a city or address"
          onSelect={(place) => setTrip({ destination: place })}
        />
      </div>
    </div>
  );
}
