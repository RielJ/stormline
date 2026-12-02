import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { apiGet, ApiRequestError } from "@/shared/api/client";
import type { Suggestion } from "@/shared/api/types";
import { useDebouncedValue } from "@/features/geocoding/use-debounced-value";

/** Server minimum for GET /api/geocode/suggest. */
export const MIN_QUERY_LENGTH = 3;
export const DEBOUNCE_MS = 250;
/** The server caches suggestions for 24 hours; so does the browser. */
const STALE_MS = 24 * 60 * 60 * 1000;

export type PlaceSuggestions =
  | { kind: "too-short" }
  | { kind: "loading" }
  | { kind: "ready"; query: string; suggestions: Suggestion[] }
  | { kind: "unavailable"; message: string; retry: () => void };

function normalize(query: string): string {
  return query.trim().replace(/\s+/g, " ").toLowerCase();
}

function unavailableMessage(error: Error): string {
  if (error instanceof ApiRequestError && error.code === "rate_limited") return error.message;
  return "Location search unavailable";
}

/**
 * Place suggestions in the US and Canada for `query` (GET /api/geocode/suggest), debounced
 * by 250 ms. Below 3 characters nothing is requested. When both geocoders fail the result
 * is `unavailable` with a `retry`.
 */
export function usePlaceSuggestions(query: string): PlaceSuggestions {
  const debounced = normalize(useDebouncedValue(query, DEBOUNCE_MS));
  const typed = normalize(query);
  const enabled = debounced.length >= MIN_QUERY_LENGTH;

  const result = useQuery({
    queryKey: ["geocode", "suggest", debounced],
    queryFn: ({ signal }) => apiGet("/api/geocode/suggest", { q: debounced }, signal),
    enabled,
    staleTime: STALE_MS,
    retry: false,
    placeholderData: keepPreviousData,
  });

  if (typed.length < MIN_QUERY_LENGTH) return { kind: "too-short" };
  if (result.isError) {
    return {
      kind: "unavailable",
      message: unavailableMessage(result.error),
      retry: () => void result.refetch(),
    };
  }
  // While the query is still changing, earlier results stay on screen; "no places" waits
  // for the answer to what was typed.
  const settled = debounced === typed && !result.isPlaceholderData;
  if (!result.data || (!settled && result.data.length === 0)) return { kind: "loading" };
  return { kind: "ready", query: debounced, suggestions: result.data };
}
