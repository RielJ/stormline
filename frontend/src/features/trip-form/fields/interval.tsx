import { Label } from "@/shared/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";
import { FieldInfo } from "@/features/trip-form/fields/field-info";
import type { IntervalMi } from "@/shared/api/types";
import { useUnits } from "@/shared/units/units-store";
import { editTrip, useEditedTrip } from "@/features/trip-form/trip-store";

const INTERVALS = [10, 25, 50] as const satisfies readonly IntervalMi[];

function toInterval(value: string): IntervalMi | undefined {
  return INTERVALS.find((mi) => String(mi) === value);
}

/**
 * Sampling interval: miles between Checkpoints (10, 25 or 50; default 25). The API takes
 * miles; in metric the labels read the same values in km (16, 40, 80).
 */
export function Interval() {
  const intervalMi = useEditedTrip((t) => t.intervalMi);
  const units = useUnits();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1.5">
          <Label id="sampling-interval-label">Sampling interval</Label>
          <FieldInfo label="Sampling interval">
            <p>
              The distance between Checkpoints, the points on each Route where the forecast is read.
            </p>
            <p>
              A shorter interval adds more Checkpoints, so small weather pockets are less likely to
              be missed.
            </p>
          </FieldInfo>
        </div>
        <p id="sampling-interval-purpose" className="text-xs text-muted-foreground">
          How often weather is checked along the Route
        </p>
      </div>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        aria-labelledby="sampling-interval-label"
        aria-describedby="sampling-interval-purpose"
        value={String(intervalMi)}
        onValueChange={(value) => {
          // Radix sends "" when the pressed item is clicked again; keep the current interval.
          const next = toInterval(value);
          if (next !== undefined) editTrip({ intervalMi: next });
        }}
      >
        {INTERVALS.map((mi) => (
          <ToggleGroupItem
            key={mi}
            value={String(mi)}
            className="data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary/90"
            aria-label={`Every ${units.intervalLabel(mi)}`}
          >
            {units.intervalLabel(mi)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
