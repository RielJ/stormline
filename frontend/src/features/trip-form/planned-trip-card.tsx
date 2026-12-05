import {
  ReadOnlyTripCard,
  type TripCardCollapseMotion,
} from "@/features/trip-form/read-only-trip-card";

type PlannedTripCardProps = {
  /** `desktop`: the floating card. `phone`: the Trip section of the results sheet. */
  variant: "desktop" | "phone";
  /** The layout's morph between the expanded card and its collapsed pill (desktop). */
  collapseMotion?: TripCardCollapseMotion;
};

/**
 * The left region of the Planned layout (contract C3): the read-only Trip card with the
 * submitted Trip, its Edit Trip, Share Trip and Plan another Trip (or a demo's exits). The
 * layout positions it, hides it and times its collapse.
 */
export function PlannedTripCard({ variant, collapseMotion }: PlannedTripCardProps) {
  if (variant === "phone") return <ReadOnlyTripCard variant="phone" />;
  return (
    <div data-testid="trip-card">
      <ReadOnlyTripCard variant="desktop" collapseMotion={collapseMotion} />
    </div>
  );
}
