import { FlaskConical } from "lucide-react";

import { usePlanStatus } from "@/features/trip-form/plan-status";
import { useDemoActive } from "@/features/demo-session/demo-session";

/**
 * The persistent **Demo Trip · Recorded forecast** banner (spec: Demo Trips), so a demo's
 * result is never mistaken for the user's Trip. It shows once the demo's Trip plan is on the
 * results surface and stays until the demo session ends; it never shows while the plan
 * request is in flight.
 */
export function DemoBanner() {
  const demo = useDemoActive();
  const planned = usePlanStatus() === "planned";
  if (!demo || !planned) return null;
  return (
    <p
      role="status"
      data-testid="demo-banner"
      className="flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-2 text-sm font-semibold text-primary"
    >
      <FlaskConical aria-hidden className="size-4 flex-none" />
      Demo Trip · Recorded forecast
    </p>
  );
}
