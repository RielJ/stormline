import { DepartureTime } from "@/features/trip-form/fields/departure-time";
import { Hos } from "@/features/trip-form/fields/hos";
import { Interval } from "@/features/trip-form/fields/interval";
import { LoadWeight } from "@/features/trip-form/fields/load-weight";
import { OriginDestination } from "@/features/trip-form/fields/origin-destination";
import { Presets } from "@/features/trip-form/fields/presets";
import { useUrlSync } from "@/features/trip-form/url-sync";
import { StressScenarioField } from "@/features/stress-scenario/stress-scenario-field";

/** The Trip form shell. Each field is a separate file owned by one ticket. */
export function TripForm() {
  useUrlSync();

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
      <Presets />
      <OriginDestination />
      <DepartureTime />
      <LoadWeight />
      <Interval />
      <Hos />
      <StressScenarioField />
    </form>
  );
}
