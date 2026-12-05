import type { PlanRequest } from "@/shared/api/types";
import { tripToSearch } from "@/features/trip-form/url-trip";

/** Where the app is served: the page's origin and path (`window.location`). */
export type AppLocation = { origin: string; pathname: string };

/**
 * The canonical Share Trip link for the submitted snapshot that produced the visible Trip
 * plan (spec: Share Trip): the app's page with both endpoint labels and coordinates, the
 * Departure time, Load weight, Sampling interval and Hours of Service state. The units
 * preference, any other query value and the hash are left out. Opening it plans the Trip
 * once.
 */
export function shareUrl({
  request,
  location,
}: {
  request: PlanRequest;
  location: AppLocation;
}): string {
  const url = new URL(location.pathname, location.origin);
  url.search = tripToSearch(request);
  return url.toString();
}
