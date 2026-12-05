import type { QueryClient } from "@tanstack/react-query";

import { resetTrip } from "@/features/trip-form/reset-trip";
import { useTripStore } from "@/features/trip-form/trip-store";

/**
 * A demo session runs while the submitted Trip came from Run demo (03's `Submission.demo`,
 * a frontend-only flag that never reaches the plan or weather API). It is read-only: no
 * editor, Re-plan, Update forecast, Share Trip or Recent trip entry.
 */
export function isDemoActive(): boolean {
  return useTripStore.getState().submitted?.demo === true;
}

/** True while a demo session runs. */
export function useDemoActive(): boolean {
  return useTripStore((s) => s.submitted?.demo === true);
}

/**
 * Ends the demo session: the demo Trip, its Trip plan and its URL values are cleared as
 * Reset does, without asking the editor for Describe. The caller decides what comes next.
 */
export function endDemo({ queryClient }: { queryClient: QueryClient }): void {
  resetTrip({ queryClient });
  useTripStore.getState().clearRequestedMode();
}
