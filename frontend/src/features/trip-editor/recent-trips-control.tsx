import { useState } from "react";
import { History } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { nextHourLocal } from "@/shared/lib/local-time";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import { DEFAULT_TRIP, editTrip } from "@/features/trip-form/trip-store";
import { tripFromSearch } from "@/features/trip-form/url-trip";
import type { RecentTrip } from "@/features/trip-history/history";
import { RecentTripList } from "@/features/trip-history/recent-trip-list";
import { useRecentTripsStore } from "@/features/trip-history/recent-trips-store";

/**
 * Fills the editor draft with a Recent trip: its saved inputs, every other input at its
 * default, departing at the origin's next full hour. It never plans, and Cancel still
 * restores the Trip from before the editor opened.
 */
function fillDraft(trip: RecentTrip): void {
  const inputs = tripFromSearch(trip.search);
  if (!inputs) return;
  editTrip({ ...DEFAULT_TRIP, ...inputs, departureLocal: nextHourLocal(trip.timeZone) });
  const editor = useEditorStore.getState();
  editor.clearSearch("origin");
  editor.clearSearch("destination");
}

/** The editor header's **Recent trips**: newest first; choosing one fills the draft. */
export function RecentTripsControl() {
  const [open, setOpen] = useState(false);
  const empty = useRecentTripsStore((s) => s.trips.length === 0);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground">
          <History data-icon="inline-start" />
          Recent trips
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        {empty ? (
          <p className="px-1 py-2 text-sm text-muted-foreground">No recent trips yet</p>
        ) : (
          <RecentTripList
            onChoose={(trip) => {
              fillDraft(trip);
              setOpen(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
