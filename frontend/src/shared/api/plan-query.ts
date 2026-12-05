import { queryOptions, useQuery } from "@tanstack/react-query";

import { apiPost } from "@/shared/api/client";
import type { PlanRequest, PlanResponse } from "@/shared/api/types";

/** One explicit planning action: its unique id and the request it sends. */
export type PlanSubmission = { readonly id: number; readonly request: PlanRequest };

/** Where a submission's Trip plan comes from; the default asks POST /api/plan. */
export type FetchPlan<S extends PlanSubmission> = (
  submission: S,
  signal: AbortSignal,
) => Promise<PlanResponse>;

function postPlan(submission: PlanSubmission, signal: AbortSignal): Promise<PlanResponse> {
  return apiPost("/api/plan", submission.request, signal);
}

/** Every Trip plan query's key starts with this (Reset removes them all). */
export const PLAN_QUERY_ROOT = ["plan"] as const;

/**
 * The Trip plan for a submitted snapshot; idle while `submission` is null.
 *
 * The key is the submission, not the Trip: editing the Trip changes nothing here, and every
 * planning action (even of an unchanged Trip) is a new key and exactly one new request. No
 * previous data is kept, so a re-plan never shows the old Trip plan. A submission's plan
 * never goes stale; only Retry (`refetch`) asks again.
 */
export function planQueryOptions<S extends PlanSubmission>(
  submission: S | null,
  fetchPlan: FetchPlan<S> = postPlan,
) {
  return queryOptions({
    queryKey: [...PLAN_QUERY_ROOT, submission?.id ?? null, submission?.request ?? null],
    queryFn: ({ signal }) => {
      if (!submission) throw new Error("usePlanQuery ran without a submission");
      return fetchPlan(submission, signal);
    },
    enabled: submission !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    // A failed plan stays failed: a component mounting later (the failure card, the
    // planner after the landing's exit) must not send it again. Only Retry asks.
    retryOnMount: false,
  });
}

export function usePlanQuery<S extends PlanSubmission>(
  submission: S | null,
  fetchPlan?: FetchPlan<S>,
) {
  return useQuery(planQueryOptions(submission, fetchPlan));
}
