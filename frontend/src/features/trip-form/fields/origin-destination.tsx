import { useId } from "react";

import { Label } from "@/shared/ui/label";
import { DestinationSuggestions } from "@/features/destination-suggestions/destination-suggestions";
import { PlacePicker } from "@/features/geocoding/place-picker";
import { useMapPickStore } from "@/features/map-pick/map-pick-store";
import { useTripStore } from "@/features/trip-form/trip-store";
import { useSelectPlace } from "@/features/trip-form/use-select-place";

/** Origin and destination, each picked from place suggestions or on the map. */
export function OriginDestination() {
  const id = useId();
  const origin = useTripStore((s) => s.origin);
  const destination = useTripStore((s) => s.destination);
  const selectPlace = useSelectPlace();
  const startPicking = useMapPickStore((s) => s.start);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-origin`}>Origin</Label>
        <PlacePicker
          id={`${id}-origin`}
          field="origin"
          value={origin}
          placeholder="Search a city or address"
          onSelect={(place) => void selectPlace("origin", place)}
          onChooseOnMap={() => startPicking("origin")}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-destination`}>Destination</Label>
        <PlacePicker
          id={`${id}-destination`}
          field="destination"
          value={destination}
          placeholder="Search a city or address"
          onSelect={(place) => void selectPlace("destination", place)}
          onChooseOnMap={() => startPicking("destination")}
        />
        <DestinationSuggestions />
      </div>
    </div>
  );
}
