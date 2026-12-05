import { DepartureTime } from "@/features/trip-form/fields/departure-time";
import { LoadWeight } from "@/features/trip-form/fields/load-weight";
import { OriginDestination } from "@/features/trip-form/fields/origin-destination";

/**
 * The Trip editor's main fields, bound to the editor draft: places, Departure time and
 * Load weight. Each field is a separate file. Enter commits a value but never plans.
 */
export function TripForm() {
  return (
    <div className="flex flex-col gap-4">
      <OriginDestination />
      <DepartureTime />
      <LoadWeight />
    </div>
  );
}
