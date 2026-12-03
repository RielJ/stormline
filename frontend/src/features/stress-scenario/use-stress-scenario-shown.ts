import { useState } from "react";

import type { Scenario } from "@/shared/api/types";

type ShownPlan = {
  /** The scenario of the Trip being planned (the form). */
  scenario: Scenario;
  /** A Trip plan is on screen. */
  hasPlan: boolean;
  /** The plan on screen belongs to an earlier request (kept while the next one loads). */
  isPlaceholderData: boolean;
};

/**
 * Whether the views must carry the Stress scenario badge: while the switch is on, and
 * while a plan made under the Stress scenario is still on screen after it is switched off
 * (the previous plan stays visible until the live one arrives).
 */
export function useStressScenarioShown({ scenario, hasPlan, isPlaceholderData }: ShownPlan) {
  // The scenario of the plan on screen, updated during render once a plan for the current
  // request has arrived (React's "store information from previous renders" pattern).
  const [planScenario, setPlanScenario] = useState<Scenario>(scenario);
  if (hasPlan && !isPlaceholderData && planScenario !== scenario) setPlanScenario(scenario);
  return scenario === "stress" || (hasPlan && planScenario === "stress");
}
