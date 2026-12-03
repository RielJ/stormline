import { useQuery } from "@tanstack/react-query";

import { apiGet } from "@/shared/api/client";

/** The spec's waking-server budget: retry every 3 s for up to 90 s. */
export const HEALTH_RETRY_MS = 3_000;
export const HEALTH_BUDGET_MS = 90_000;

/**
 * GET /api/health until it answers: pending while the hosted backend wakes up, an error
 * once 90 s of retries have failed (refetch to try again).
 */
export function useHealthQuery() {
  return useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => apiGet("/api/health", {}, signal),
    retry: HEALTH_BUDGET_MS / HEALTH_RETRY_MS,
    retryDelay: HEALTH_RETRY_MS,
    staleTime: Infinity,
  });
}
