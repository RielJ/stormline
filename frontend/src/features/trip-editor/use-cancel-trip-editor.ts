import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { returnToLanding } from "@/features/landing/canvas-transition";
import { cancelTripEditor } from "@/features/trip-editor/open-trip-editor";
import { useTripStore } from "@/features/trip-form/trip-store";

/**
 * The editor's Cancel and Escape. The page is the landing, the editor, or a Trip; never an
 * empty planner. So with a Trip submitted the draft is dropped and that Trip shows again
 * unchanged; with none (Plan a Trip, Reset, Plan your own Trip) it goes back to the landing.
 */
export function useCancelTripEditor(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    if (useTripStore.getState().submitted === null) returnToLanding({ queryClient });
    else cancelTripEditor();
  }, [queryClient]);
}
