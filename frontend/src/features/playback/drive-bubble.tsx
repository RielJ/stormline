import type { PlanResponse } from "@/shared/api/types";

type DriveBubbleProps = {
  plan: PlanResponse;
};

/**
 * STUB, filled by ticket 12: the bubble over the map that follows the Truck marker while
 * a Drive plays. Renders inside MapShell, so it may call `useMapCamera()`. Renders
 * nothing until then.
 */
export function DriveBubble(_props: DriveBubbleProps) {
  return null;
}
