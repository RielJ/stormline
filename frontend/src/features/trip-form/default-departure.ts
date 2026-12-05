import { useEffect } from "react";

import type { Place } from "@/shared/api/types";
import { nextHourLocal } from "@/shared/lib/local-time";
import { useOriginTimeZone } from "@/features/geocoding/use-origin-time-zone";
import { editTrip, useTripStore, type TripInputs } from "@/features/trip-form/trip-store";

type LatLon = Pick<Place, "lat" | "lon">;

/** A time zone answer, with the origin it was asked for. */
export type OriginZone = { origin: LatLon; timeZone: string };

/**
 * The Departure time a draft gets when its origin's zone resolves: the next full hour in
 * that zone, if the draft has an origin, still has no Departure time, and the answer is for
 * its current origin. Null otherwise, so a Departure time already set is never replaced
 * and an answer for an origin that is no longer current is ignored.
 */
export function defaultDeparture(
  draft: Pick<TripInputs, "origin" | "departureLocal"> | null,
  zone: OriginZone,
  now: Date = new Date(),
): string | null {
  const origin = draft?.origin;
  if (!origin || draft.departureLocal !== null) return null;
  if (origin.lat !== zone.origin.lat || origin.lon !== zone.origin.lon) return null;
  return nextHourLocal(zone.timeZone, now);
}

/**
 * The one rule that fills an editor draft's Departure time: whenever the draft has an
 * origin and no Departure time, it departs at the next full hour in the origin's zone once
 * that zone resolves. It covers every way the origin is set (a search, a suggestion, Swap,
 * a map pick, Back to Trip, a Trip link), so none of them fills the time itself. If the
 * zone lookup fails, the Departure time field keeps asking for a time.
 *
 * Mount it once, in a component that lives as long as the page (the Trip editor).
 */
export function useDefaultDeparture(): void {
  const origin = useTripStore((s) => s.draft?.origin ?? null);
  const needsDeparture = useTripStore((s) => s.draft?.departureLocal === null);
  // Asks for the zone only while it would fill something.
  const timeZone = useOriginTimeZone(needsDeparture ? origin : null);

  useEffect(() => {
    if (!origin || !timeZone) return;
    const departureLocal = defaultDeparture(useTripStore.getState().draft, { origin, timeZone });
    if (departureLocal !== null) editTrip({ departureLocal });
  }, [origin, timeZone]);
}
