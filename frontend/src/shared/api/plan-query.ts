import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { apiPost } from "@/shared/api/client";
import type { PlanRequest } from "@/shared/api/types";

/**
 * The Trip plan for a complete request; idle while `request` is null.
 * Keeps the previous plan on screen while a new one loads.
 */
export function usePlanQuery(request: PlanRequest | null) {
  return useQuery({
    queryKey: ["plan", request],
    queryFn: ({ signal }) => {
      if (!request) throw new Error("usePlanQuery ran without a request");
      return apiPost("/api/plan", request, signal);
    },
    enabled: request !== null,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}
