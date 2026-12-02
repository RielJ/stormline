import type { PlanResponse } from "@/shared/api/types";
import { boundsOf, type Bounds } from "@/shared/map/bounds";

/** The box that frames every Route of a plan. */
export function routeBounds(plan: PlanResponse): Bounds | null {
  return boundsOf(plan.routes.flatMap((route) => route.polyline));
}
