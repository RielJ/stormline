import type { Place } from "@/shared/api/types";
import { editTrip } from "@/features/trip-form/trip-store";

/**
 * Sets the edited Trip's origin or destination, from a search, a suggestion or the map.
 * It writes only the open editor draft and never plans. A new origin with no Departure
 * time yet gets one from `useDefaultDeparture` once its zone resolves.
 */
export function useSelectPlace() {
  return (field: "origin" | "destination", place: Place): void => {
    editTrip({ [field]: place });
  };
}
