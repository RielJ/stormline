import { useEffect, useRef } from "react";

import { tripFromSearch, tripToSearch } from "@/features/trip-form/url-trip";
import { usePlanRequest, useTripStore } from "@/features/trip-form/trip-store";

/**
 * Mirrors the Trip inputs to the page URL and back.
 *
 * - On load, a URL with complete inputs fills the Trip; `usePlanRequest` then becomes
 *   non-null and the page plans it automatically.
 * - Whenever the Trip is complete (the form plans it), its inputs replace the URL's query,
 *   so the address bar is always a link that reopens the same Trip plan.
 */
export function useUrlSync(): void {
  const request = usePlanRequest();
  const hydrated = useRef(false);

  // Declared first so it runs before the write below on the first commit.
  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    const inputs = tripFromSearch(window.location.search);
    if (inputs) useTripStore.getState().setTrip(inputs);
  }, []);

  useEffect(() => {
    if (!request) return;
    const search = `?${tripToSearch(request)}`;
    if (search === window.location.search) return;
    const url = `${window.location.pathname}${search}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", url);
  }, [request]);
}
