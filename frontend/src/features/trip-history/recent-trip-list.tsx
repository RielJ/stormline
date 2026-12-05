import { ChevronRight, History } from "lucide-react";
import { useId } from "react";

import { useUnits } from "@/shared/units/units-store";
import { tripFromSearch } from "@/features/trip-form/url-trip";
import { savedAgo, type RecentTrip } from "@/features/trip-history/history";
import { replayRecentTrip, useRecentTripsStore } from "@/features/trip-history/recent-trips-store";

/**
 * Recent trips as a list of buttons, newest first. Choosing one fills the committed Trip
 * (`replayRecentTrip`); with `onChoose` only `onChoose` runs, e.g. to fill the editor draft.
 * Neither plans. Renders nothing while the history is empty, so callers need no check of
 * their own.
 */
export function RecentTripList({ onChoose }: { onChoose?: (trip: RecentTrip) => void }) {
  const trips = useRecentTripsStore((s) => s.trips);
  const clear = useRecentTripsStore((s) => s.clear);
  const units = useUnits();
  const headingId = useId();
  if (trips.length === 0) return null;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={headingId} className="flex items-center gap-1.5 text-sm font-medium">
          <History aria-hidden className="size-3.5 text-muted-foreground" />
          Recent trips
        </h3>
        <button
          type="button"
          onClick={clear}
          className="rounded text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Clear
        </button>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-lg border">
        {trips.map((trip) => {
          const loadLb = tripFromSearch(trip.search)?.loadLb;
          return (
            <li key={trip.search} className="not-first:border-t">
              <button
                type="button"
                onClick={() => (onChoose ? onChoose(trip) : replayRecentTrip(trip))}
                className="group flex w-full items-center gap-2 py-2 pr-2.5 pl-3 text-left transition-colors duration-150 hover:bg-muted focus-visible:-outline-offset-2"
              >
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm leading-tight font-medium">{trip.label}</span>
                  <span className="text-xs leading-tight text-muted-foreground tabular-nums">
                    {loadLb == null ? "" : `${units.weight(loadLb)} · `}
                    {savedAgo(trip.savedAt)}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-3.5 flex-none text-muted-foreground/70 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
