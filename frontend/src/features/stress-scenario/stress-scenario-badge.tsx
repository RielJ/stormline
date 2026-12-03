import { CloudLightning } from "lucide-react";

import { Badge } from "@/shared/ui/badge";

export const STRESS_SCENARIO_BADGE_TEXT = "Stress scenario: simulated weather";

/** Marks a view that shows the replayed storm, so it is never taken for a real forecast. */
export function StressScenarioBadge({ className }: { className?: string }) {
  return (
    <Badge variant="default" className={className}>
      <CloudLightning data-icon="inline-start" aria-hidden="true" />
      {STRESS_SCENARIO_BADGE_TEXT}
    </Badge>
  );
}
