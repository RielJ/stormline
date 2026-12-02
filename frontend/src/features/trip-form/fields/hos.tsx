import { useId } from "react";

import { Label } from "@/shared/ui/label";
import { Switch } from "@/shared/ui/switch";
import { useTripStore } from "@/features/trip-form/trip-store";

/** Hours of Service switch (ADR-0007): on by default; off plans no Rest stops. */
export function Hos() {
  const hos = useTripStore((s) => s.hos);
  const setTrip = useTripStore((s) => s.setTrip);
  const switchId = useId();
  const hintId = useId();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={switchId}>Hours of Service</Label>
        <Switch
          id={switchId}
          checked={hos}
          aria-describedby={hintId}
          onCheckedChange={(checked) => setTrip({ hos: checked })}
        />
      </div>
      <p id={hintId} className="text-sm text-muted-foreground">
        {hos
          ? "30-min Break after 8 h of driving, 10-h Off-duty period after 11 h."
          : "Off: ETAs count driving time only."}
      </p>
    </div>
  );
}
