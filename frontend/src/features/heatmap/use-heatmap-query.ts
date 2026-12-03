import { useQuery } from "@tanstack/react-query";

import { apiGetPath } from "@/shared/api/client";

/**
 * The Heatmap for a Trip plan, fetched once its `plan_id` is known (ADR-0009): a separate
 * request after the Trip plan, so the Routes show without waiting for it. All 49 hours
 * arrive at once; the slider never refetches. Failures are not retried automatically:
 * the slider offers a retry instead.
 */
export function useHeatmapQuery(planId: string | undefined) {
  return useQuery({
    queryKey: ["heatmap", planId],
    queryFn: ({ signal }) => {
      if (!planId) throw new Error("useHeatmapQuery ran without a plan_id");
      return apiGetPath("/api/heatmap/{plan_id}", { plan_id: planId }, signal);
    },
    enabled: planId !== undefined,
    staleTime: 30 * 60 * 1000,
    retry: false,
  });
}
