import { queryOptions, useQuery } from "@tanstack/react-query";

import { apiGet } from "@/shared/api/client";
import type { Place } from "@/shared/api/types";

type LatLon = Pick<Place, "lat" | "lon">;

/** Query options for the IANA time zone at a point (GET /api/geocode/timezone). */
export function timeZoneQuery({ lat, lon }: LatLon) {
  // ~10 m precision: nearby points share one cache entry.
  const point = { lat: lat.toFixed(4), lon: lon.toFixed(4) };
  return queryOptions({
    queryKey: ["geocode", "timezone", point.lat, point.lon],
    queryFn: async ({ signal }) => {
      const body = await apiGet("/api/geocode/timezone", point, signal);
      return body.timezone;
    },
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  });
}

/** The origin's IANA time zone; undefined until the origin is set and its zone is known. */
export function useOriginTimeZone(origin: LatLon | null): string | undefined {
  const { data } = useQuery({
    ...timeZoneQuery(origin ?? { lat: 0, lon: 0 }),
    enabled: origin !== null,
  });
  return origin ? data : undefined;
}
