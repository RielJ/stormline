import type { PlanResponse } from "@/shared/api/types";
import { RouteDecisionCard } from "@/features/recommendation/route-decision-card";

type RouteDecisionSlotProps = {
  /** The revealed Trip plan, if any. */
  plan: PlanResponse | undefined;
  /** `desktop`: the floating right card. `phone`: the Route part of the results sheet. */
  variant: "desktop" | "phone";
};

/**
 * The right region of the Planned layout (contract C3): the Route decision card once a
 * Trip plan is revealed. The layout positions it and hides it.
 */
export function RouteDecisionSlot({ plan, variant }: RouteDecisionSlotProps) {
  const content = plan ? <RouteDecisionCard plan={plan} /> : null;
  if (variant === "phone") return content;
  return (
    <aside
      // The name and test id stay those of the card it replaced, so the specs that find the
      // right card keep working.
      aria-label="Recommended route"
      data-testid="recommendation-card"
      // A flex item of the layout's right column, which caps the height above the dock.
      className="floating-card min-h-0 w-[344px] overflow-auto overscroll-contain p-3.5 max-[1240px]:w-[316px]"
    >
      {content}
    </aside>
  );
}
