import { OctagonAlert } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";

/**
 * Shown when every eligible Route has No Travel miles (`recommendation.all_no_travel`):
 * the least bad Route is still recommended, but none is safe at this departure (ADR-0006).
 */
export function NoSafeRouteBanner() {
  return (
    <Alert variant="destructive">
      <OctagonAlert />
      <AlertTitle>No safe route at this departure — consider delaying.</AlertTitle>
      <AlertDescription>
        Even Route A, the least bad, crosses No Travel weather.
      </AlertDescription>
    </Alert>
  );
}
