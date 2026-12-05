import { ChevronRight, History, X } from "lucide-react";
import { useId } from "react";

import { useUnits } from "@/shared/units/units-store";
import { formatDeparture } from "@/features/trip-form/trip-card-rows";
import { tripFromSearch } from "@/features/trip-form/url-trip";
import { savedAgo, type RecentTrip, type RecentTripStatus } from "@/features/trip-history/history";
import { replayRecentTrip, useRecentTripsStore } from "@/features/trip-history/recent-trips-store";

/** The status shown beside a Recent trip; a planned one needs no word. */
const STATUS_LABEL: Record<RecentTripStatus, string | null> = {
  planned: null,
  failed: "Failed",
  unfinished: "Not finished",
};

/**
 * Moves focus off a row about to be removed: to the next row's Remove, else the previous
 * row's, so the keyboard stays in the list.
 */
function focusNeighbour(row: Element | null): void {
  const next = row?.nextElementSibling ?? row?.previousElementSibling;
  const button = next?.querySelector<HTMLElement>("[data-remove-recent-trip]");
  button?.focus();
}

/**
 * Recent trips as a list of buttons, newest first, each with its Departure time, its status when
 * it did not plan and a Remove button. Choosing one fills the committed Trip (`replayRecentTrip`); with
 * `onChoose` only `onChoose` runs, e.g. to fill the editor draft. Neither plans. Renders
 * nothing while the history is empty, so callers need no check of their own.
 */
export function RecentTripList({ onChoose }: { onChoose?: (trip: RecentTrip) => void }) {
  const trips = useRecentTripsStore((s) => s.trips);
  const clear = useRecentTripsStore((s) => s.clear);
  const remove = useRecentTripsStore((s) => s.remove);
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
          const inputs = tripFromSearch(trip.search);
          const loadLb = inputs?.loadLb;
          const status = STATUS_LABEL[trip.status];
          return (
            <li key={trip.search} className="flex items-stretch not-first:border-t">
              <button
                type="button"
                onClick={() => (onChoose ? onChoose(trip) : replayRecentTrip(trip))}
                className="group flex min-w-0 flex-1 items-center gap-2 py-2 pr-1 pl-3 text-left transition-colors duration-150 hover:bg-muted focus-visible:-outline-offset-2"
              >
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm leading-tight font-medium">{trip.label}</span>
                  <span className="text-xs leading-tight text-muted-foreground tabular-nums">
                    {inputs?.departureLocal ? (
                      <span data-recent-trip-departure>
                        {formatDeparture(inputs.departureLocal, trip.timeZone)} ·{" "}
                      </span>
                    ) : null}
                    {loadLb == null ? "" : `${units.weight(loadLb)} · `}
                    {status === null ? null : (
                      <span
                        data-recent-trip-status={trip.status}
                        className={
                          trip.status === "failed" ? "text-destructive" : "text-foreground/70"
                        }
                      >
                        {status} ·{" "}
                      </span>
                    )}
                    {savedAgo(trip.savedAt)}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-3.5 flex-none text-muted-foreground/70 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                />
              </button>
              <button
                type="button"
                data-remove-recent-trip
                aria-label={`Remove ${trip.label} from Recent trips`}
                title="Remove"
                onClick={(event) => {
                  focusNeighbour(event.currentTarget.closest("li"));
                  remove(trip.search);
                }}
                className="flex w-9 flex-none items-center justify-center text-muted-foreground/70 transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:-outline-offset-2"
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
