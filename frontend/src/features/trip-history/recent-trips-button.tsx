import { History } from "lucide-react";
import { useState } from "react";

import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { RecentTripList } from "@/features/trip-history/recent-trip-list";
import { useRecentTripsStore } from "@/features/trip-history/recent-trips-store";

/**
 * The Trip card header's way back to Recent trips once a Trip is set (the No-trip card
 * shows them before). Hidden while the history is empty.
 */
export function RecentTripsButton() {
  const [open, setOpen] = useState(false);
  const count = useRecentTripsStore((s) => s.trips.length);
  if (count === 0) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Recent trips" title="Recent trips">
          <History />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <RecentTripList onChoose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
