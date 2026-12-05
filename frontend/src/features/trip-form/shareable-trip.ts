import type { Place, PlanRequest } from "@/shared/api/types";
import type { PlanStatus } from "@/features/trip-form/plan-status";
import { planRequestOf, type Submission, type TripInputs } from "@/features/trip-form/trip-store";

function samePlace(a: Place, b: Place): boolean {
  return a.label === b.label && a.lat === b.lat && a.lon === b.lon;
}

/** Two requests plan the same Trip: every input matches. */
export function samePlanRequest(a: PlanRequest, b: PlanRequest): boolean {
  return (
    samePlace(a.origin, b.origin) &&
    samePlace(a.destination, b.destination) &&
    a.departure_local === b.departure_local &&
    a.load_lb === b.load_lb &&
    a.interval_mi === b.interval_mi &&
    a.hos === b.hos &&
    a.hos_driven_h === b.hos_driven_h &&
    a.hos_since_break_h === b.hos_since_break_h
  );
}

/**
 * The Trip a Share Trip link may carry (spec: Share Trip), or null when sharing is hidden.
 * It is the submitted snapshot that produced the visible Trip plan, and only when that plan
 * succeeded, is not a demo, matches the committed Trip, and no editor draft is open.
 */
export function shareableTrip({
  committed,
  submitted,
  status,
  draftOpen,
}: {
  committed: TripInputs;
  submitted: Submission | null;
  status: PlanStatus;
  draftOpen: boolean;
}): PlanRequest | null {
  if (!submitted || submitted.demo || status !== "planned" || draftOpen) return null;
  const current = planRequestOf(committed);
  if (!current || !samePlanRequest(current, submitted.request)) return null;
  return submitted.request;
}
