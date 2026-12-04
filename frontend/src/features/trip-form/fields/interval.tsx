import { Label } from "@/shared/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";
import type { IntervalMi } from "@/shared/api/types";
import { useUnits } from "@/shared/units/units-store";
import { useTripStore } from "@/features/trip-form/trip-store";

const INTERVALS = [10, 25, 50] as const satisfies readonly IntervalMi[];

function toInterval(value: string): IntervalMi | undefined {
  return INTERVALS.find((mi) => String(mi) === value);
}

/**
 * Sampling interval: miles between Checkpoints (10, 25 or 50; default 25). The API takes
 * miles; in metric the labels read the same values in km (16, 40, 80).
 */
export function Interval() {
  const intervalMi = useTripStore((s) => s.intervalMi);
  const setTrip = useTripStore((s) => s.setTrip);
  const units = useUnits();

  return (
    <div className="flex flex-col gap-2">
      <Label id="sampling-interval-label">Sampling interval</Label>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        aria-labelledby="sampling-interval-label"
        value={String(intervalMi)}
        onValueChange={(value) => {
          // Radix sends "" when the pressed item is clicked again; keep the current interval.
          const next = toInterval(value);
          if (next !== undefined) setTrip({ intervalMi: next });
        }}
      >
        {INTERVALS.map((mi) => (
          <ToggleGroupItem
            key={mi}
            value={String(mi)}
            aria-label={`Every ${units.intervalLabel(mi)}`}
          >
            {units.intervalLabel(mi)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
