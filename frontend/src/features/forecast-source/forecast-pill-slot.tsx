import type { PlanResponse } from "@/shared/api/types";

import { ForecastPill } from "./forecast-pill";

type ForecastPillSlotProps = {
  plan: PlanResponse;
};

/**
 * The forecast source pill region of the Planned layout (contract C3): the floating pill
 * above the dock, keyed on the Trip plan so a new plan starts collapsed.
 */
export function ForecastPillSlot({ plan }: ForecastPillSlotProps) {
  return <ForecastPill key={plan.plan_id} forecast={plan.forecast} />;
}
