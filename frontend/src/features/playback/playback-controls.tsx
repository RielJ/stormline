import type { PlanResponse } from "@/shared/api/types";

type PlaybackControlsProps = {
  plan: PlanResponse;
};

/**
 * STUB, filled by ticket 12: Drive (one Route) and Play all, beside the Heatmap slider.
 * Renders inside MapShell, so it may call `useMapCamera()`. Renders nothing until then.
 */
export function PlaybackControls(_props: PlaybackControlsProps) {
  return null;
}
