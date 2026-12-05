import { useQuery } from "@tanstack/react-query";

import { apiGet, ApiRequestError } from "@/shared/api/client";
import type { Suggestion } from "@/shared/api/types";

/** The server caches suggestions for 24 hours; so does the browser. */
const STALE_MS = 24 * 60 * 60 * 1000;

export type PlaceSuggestions =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; query: string; suggestions: Suggestion[] }
  | { kind: "unavailable"; message: string; retry: () => void };

function unavailableMessage(error: Error): string {
  if (error instanceof ApiRequestError && error.code === "rate_limited") return error.message;
  return "Location search unavailable";
}

/**
 * Place suggestions in the US and Canada for a submitted search (GET /api/geocode/suggest).
 * `query` is the normalized text the user sent with Enter or Search places, or null before
 * any: typing alone never requests. One search sends one request; a repeated one is served
 * from the 24-hour cache. When both geocoders fail the result is `unavailable` with a
 * `retry`.
 */
export function usePlaceSuggestions(query: string | null): PlaceSuggestions {
  const result = useQuery({
    queryKey: ["geocode", "suggest", query],
    queryFn: ({ signal }) => apiGet("/api/geocode/suggest", { q: query ?? "" }, signal),
    enabled: query !== null,
    staleTime: STALE_MS,
    retry: false,
  });

  if (query === null) return { kind: "idle" };
  if (result.isError) {
    return {
      kind: "unavailable",
      message: unavailableMessage(result.error),
      retry: () => void result.refetch(),
    };
  }
  if (!result.data) return { kind: "loading" };
  return { kind: "ready", query, suggestions: result.data };
}
