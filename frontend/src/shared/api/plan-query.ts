import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { apiPost } from "@/shared/api/client";
import type { PlanRequest } from "@/shared/api/types";

/**
 * The Trip plan for a complete request; idle while `request` is null.
 * Keeps the previous plan on screen while a new one loads, but not once the Trip is
 * incomplete (a reset or a cleared field): then nothing is loading to replace it.
 */
export function usePlanQuery(request: PlanRequest | null) {
  return useQuery({
    queryKey: ["plan", request],
    queryFn: ({ signal }) => {
      if (!request) throw new Error("usePlanQuery ran without a request");
      return apiPost("/api/plan", request, signal);
    },
    enabled: request !== null,
    placeholderData: request ? keepPreviousData : undefined,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}
