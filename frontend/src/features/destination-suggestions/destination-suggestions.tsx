import { useMemo } from "react";

import { useUnits } from "@/shared/units/units-store";
import { suggestDestinations, type Haul } from "@/features/destination-suggestions/suggest";
import { useTripStore } from "@/features/trip-form/trip-store";
import { useSelectPlace } from "@/features/trip-form/use-select-place";

const HAUL_LABEL: Record<Haul, string> = { short: "Short", medium: "Medium", long: "Long" };

/**
 * Three freight hubs at a short, a medium and a long haul from the origin, shown while the
 * Trip has an origin and no destination. Choosing one sets it as the destination, and the
 * Trip plans as soon as the rest of its inputs are in.
 */
export function DestinationSuggestions() {
  const origin = useTripStore((s) => s.origin);
  const hasDestination = useTripStore((s) => s.destination !== null);
  const selectPlace = useSelectPlace();
  const units = useUnits();
  const suggestions = useMemo(() => (origin ? suggestDestinations(origin) : []), [origin]);

  if (!origin || hasDestination || suggestions.length === 0) return null;

  return (
    <section aria-label="Suggested destinations" className="flex flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">Or try a freight hub:</p>
      <ul className="flex flex-col gap-1">
        {suggestions.map(({ haul, place, approxMi }) => (
          <li key={haul}>
            <button
              type="button"
              onClick={() => void selectPlace("destination", place)}
              className="flex w-full items-baseline justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="truncate font-medium">{place.label}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {HAUL_LABEL[haul]} · about {units.distance(approxMi)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
