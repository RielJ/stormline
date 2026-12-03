import { useId } from "react";

import { Label } from "@/shared/ui/label";
import { Switch } from "@/shared/ui/switch";
import { useTripStore } from "@/features/trip-form/trip-store";

/**
 * Stress scenario switch: off by default. On, the Trip plan replays a recorded storm along
 * the Trip instead of the live forecast, sent as `scenario: "stress"` (kept in the URL).
 */
export function StressScenarioField() {
  const stress = useTripStore((s) => s.scenario === "stress");
  const setTrip = useTripStore((s) => s.setTrip);
  const switchId = useId();
  const hintId = useId();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={switchId}>Stress scenario</Label>
        <Switch
          id={switchId}
          checked={stress}
          aria-describedby={hintId}
          onCheckedChange={(checked) => setTrip({ scenario: checked ? "stress" : "live" })}
        />
      </div>
      <p id={hintId} className="text-sm text-muted-foreground">
        {stress
          ? "Replays the March 2019 Plains blizzard along the Trip instead of the live forecast."
          : "Off: the live forecast."}
      </p>
    </div>
  );
}
