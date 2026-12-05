import { useEffect, useRef } from "react";

import { openTripEditor } from "@/features/trip-editor/open-trip-editor";
import { readTripLink, tripToSearch } from "@/features/trip-form/url-trip";
import { usePlanRequest, useTripStore } from "@/features/trip-form/trip-store";

/**
 * Mirrors the committed Trip to the page URL and back. Call it once, from the page.
 *
 * - On load, a complete link (places, Departure time and Load weight) fills the committed
 *   Trip and is submitted exactly once: the only planning no button starts. An incomplete
 *   or invalid link opens the Trip editor from the link's valid values and names each
 *   field that needs attention. A page with no Trip values shows the landing.
 * - Whenever the committed Trip is complete, its inputs replace the URL's query. The URL
 *   describes the committed Trip, not necessarily the Trip plan on screen. Unknown
 *   parameters (a legacy `scenario`) and the global units are never written.
 */
export function useUrlSync(): void {
  const request = usePlanRequest();
  const hydrated = useRef(false);

  // Declared first so it runs before the write below on the first commit.
  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    const link = readTripLink(window.location.search);
    switch (link.kind) {
      case "complete": {
        const trip = useTripStore.getState();
        trip.setTrip(link.inputs);
        trip.planTrip();
        return;
      }
      case "needs-attention":
        openTripEditor({ prefill: "empty", draft: link.inputs, urlIssues: link.issues });
        return;
      case "none":
        // The landing (features/landing) shows instead; it opens the editor on Plan a Trip.
        return;
    }
  }, []);

  useEffect(() => {
    if (!request) return;
    const search = `?${tripToSearch(request)}`;
    if (search === window.location.search) return;
    const url = `${window.location.pathname}${search}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", url);
  }, [request]);
}
