import { useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { apiPost } from "@/shared/api/client";
import { usePlanQuery } from "@/shared/api/plan-query";
import type { PlanRequest, PlanResponse } from "@/shared/api/types";
import { replayDemoPlan } from "@/features/demo-replay/demo-replay";
import { replayRecordedTrip } from "@/features/recorded-trip/replay";
import { findRecording } from "@/features/recorded-trip/trip-recordings";
import { shareableTrip } from "@/features/trip-form/shareable-trip";
import { committedTrip, useTripStore, type Submission } from "@/features/trip-form/trip-store";

/**
 * Where the latest explicit planning action stands:
 * - `idle`: nothing submitted (a fresh page, or after Reset).
 * - `planning`: the request (or its Retry) is in flight.
 * - `planned`: its Trip plan arrived.
 * - `failed`: it failed; Retry repeats it.
 */
export type PlanStatus = "idle" | "planning" | "planned" | "failed";

/** The plan query's fields the status reads. */
type PlanQueryView = { isFetching: boolean; isError: boolean; hasPlan: boolean };

export function planStatus({
  submitted,
  query,
}: {
  submitted: boolean;
  query: PlanQueryView;
}): PlanStatus {
  if (!submitted) return "idle";
  // A Retry after a failure is planning again, not still failed.
  if (query.isFetching) return "planning";
  if (query.isError) return "failed";
  return query.hasPlan ? "planned" : "planning";
}

/**
 * A demo replays its recording. The user's own Trip replays the Recorded Trip saved for the
 * same request, unless the action asked for a fresh plan; otherwise it asks POST /api/plan.
 */
async function fetchSubmittedPlan(
  submission: Submission,
  signal: AbortSignal,
): Promise<PlanResponse> {
  if (submission.demo) return replayDemoPlan(submission.demo, signal);
  if (!submission.live) {
    const recorded = await replayRecordedTrip(() => findRecording(submission.request), signal);
    if (recorded) return recorded;
  }
  return apiPost("/api/plan", submission.request, signal);
}

/** The submitted snapshot and its plan query (several callers share one request). */
export function useSubmittedPlan() {
  const submitted = useTripStore((s) => s.submitted);
  const query = usePlanQuery(submitted, fetchSubmittedPlan);
  return { submitted, query };
}

export function usePlanStatus(): PlanStatus {
  const { submitted, query } = useSubmittedPlan();
  return planStatus({
    submitted: submitted !== null,
    query: {
      isFetching: query.isFetching,
      isError: query.isError,
      hasPlan: query.data !== undefined,
    },
  });
}

/** The Trip plan on screen: the submission's plan, hidden while an editor draft is open. */
export function useShownPlan(): PlanResponse | undefined {
  const { query } = useSubmittedPlan();
  const draftOpen = useTripStore((s) => s.draft !== null);
  return draftOpen ? undefined : query.data;
}

/** The snapshot a Share Trip link may carry, or null while sharing is hidden. */
export function useShareableTrip(): PlanRequest | null {
  const status = usePlanStatus();
  const submitted = useTripStore((s) => s.submitted);
  const draftOpen = useTripStore((s) => s.draft !== null);
  const committed = useTripStore(useShallow(committedTrip));
  return useMemo(
    () => shareableTrip({ committed, submitted, status, draftOpen }),
    [committed, submitted, status, draftOpen],
  );
}

/**
 * Tells the Trip store when a submission's Trip plan arrives, so the recovery copy follows
 * the last successful plan. Call it once, from the page.
 */
export function useMarkPlanned(submitted: Submission | null, plan: PlanResponse | undefined) {
  const id = submitted?.id;
  const planned = plan !== undefined;
  useEffect(() => {
    if (id !== undefined && planned) useTripStore.getState().markPlanned(id);
  }, [id, planned]);
}
