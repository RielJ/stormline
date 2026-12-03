import type { PlanResponse } from "@/shared/api/types";

type RouteHoverCardProps = {
  plan: PlanResponse;
};

/**
 * STUB, filled by ticket 18: the card for the Route line under the pointer, listing its
 * `keyNodes`. Renders over the map (MapShell's pick radius is 8 px, so a thin Route line
 * under Checkpoint dots can be hovered). Renders nothing until then.
 */
export function RouteHoverCard(_props: RouteHoverCardProps) {
  return null;
}
