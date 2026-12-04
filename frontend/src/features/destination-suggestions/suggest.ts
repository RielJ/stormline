import type { Place } from "@/shared/api/types";

/**
 * Destination suggestions: once an origin is set and no destination, three US freight
 * hubs at a short, a medium and a long haul from it. Bundled, so suggesting costs no
 * geocoding or routing call; only planning one does.
 */

export type Haul = "short" | "medium" | "long";

export type Suggestion = {
  haul: Haul;
  place: Place;
  /** Rough driving distance: the straight line times ROAD_FACTOR, rounded to 10 mi. */
  approxMi: number;
};

/** Major US freight markets (metro centres). */
export const FREIGHT_HUBS: readonly Place[] = [
  { label: "Chicago, IL", lat: 41.8781, lon: -87.6298 },
  { label: "Indianapolis, IN", lat: 39.7684, lon: -86.1581 },
  { label: "Columbus, OH", lat: 39.9612, lon: -82.9988 },
  { label: "Detroit, MI", lat: 42.3314, lon: -83.0458 },
  { label: "St. Louis, MO", lat: 38.627, lon: -90.1994 },
  { label: "Kansas City, MO", lat: 39.0997, lon: -94.5786 },
  { label: "Memphis, TN", lat: 35.1495, lon: -90.049 },
  { label: "Nashville, TN", lat: 36.1627, lon: -86.7816 },
  { label: "Louisville, KY", lat: 38.2527, lon: -85.7585 },
  { label: "Atlanta, GA", lat: 33.749, lon: -84.388 },
  { label: "Charlotte, NC", lat: 35.2271, lon: -80.8431 },
  { label: "Dallas, TX", lat: 32.7767, lon: -96.797 },
  { label: "Houston, TX", lat: 29.7604, lon: -95.3698 },
  { label: "San Antonio, TX", lat: 29.4241, lon: -98.4936 },
  { label: "Laredo, TX", lat: 27.5306, lon: -99.4803 },
  { label: "El Paso, TX", lat: 31.7619, lon: -106.485 },
  { label: "Oklahoma City, OK", lat: 35.4676, lon: -97.5164 },
  { label: "Albuquerque, NM", lat: 35.0844, lon: -106.6504 },
  { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
  { label: "Salt Lake City, UT", lat: 40.7608, lon: -111.891 },
  { label: "Phoenix, AZ", lat: 33.4484, lon: -112.074 },
  { label: "Los Angeles, CA", lat: 34.0522, lon: -118.2437 },
  { label: "Oakland, CA", lat: 37.8044, lon: -122.2712 },
  { label: "Reno, NV", lat: 39.5296, lon: -119.8138 },
  { label: "Boise, ID", lat: 43.615, lon: -116.2023 },
  { label: "Seattle, WA", lat: 47.6062, lon: -122.3321 },
  { label: "Portland, OR", lat: 45.5152, lon: -122.6784 },
  { label: "Billings, MT", lat: 45.7833, lon: -108.5007 },
  { label: "Fargo, ND", lat: 46.8772, lon: -96.7898 },
  { label: "Minneapolis, MN", lat: 44.9778, lon: -93.265 },
  { label: "Omaha, NE", lat: 41.2565, lon: -95.9345 },
  { label: "Pittsburgh, PA", lat: 40.4406, lon: -79.9959 },
  { label: "Harrisburg, PA", lat: 40.2732, lon: -76.8867 },
  { label: "Buffalo, NY", lat: 42.8864, lon: -78.8784 },
  { label: "Newark, NJ", lat: 40.7357, lon: -74.1724 },
  { label: "Boston, MA", lat: 42.3601, lon: -71.0589 },
  { label: "Baltimore, MD", lat: 39.2904, lon: -76.6122 },
  { label: "Jacksonville, FL", lat: 30.3322, lon: -81.6557 },
  { label: "Miami, FL", lat: 25.7617, lon: -80.1918 },
];

/** Roads are longer than the straight line; 1.2 is a common rule of thumb for US highways. */
export const ROAD_FACTOR = 1.2;

/** Each haul: the band of rough driving miles it accepts and the distance it aims for. */
export const HAULS: readonly { haul: Haul; min: number; max: number; target: number }[] = [
  { haul: "short", min: 150, max: 400, target: 250 },
  { haul: "medium", min: 450, max: 800, target: 600 },
  { haul: "long", min: 900, max: Number.POSITIVE_INFINITY, target: 1100 },
];

const EARTH_RADIUS_MI = 3958.8;

/** Great-circle distance in miles. */
export function straightLineMi(a: Place, b: Place): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Up to three hubs, one per haul, each the closest to its haul's target distance. A haul
 * with no hub in its band (an origin at the edge of the map) is left out.
 */
export function suggestDestinations(
  origin: Place,
  hubs: readonly Place[] = FREIGHT_HUBS,
): Suggestion[] {
  const withMiles = hubs.map((place) => ({
    place,
    roadMi: straightLineMi(origin, place) * ROAD_FACTOR,
  }));
  const out: Suggestion[] = [];
  for (const { haul, min, max, target } of HAULS) {
    let best: (typeof withMiles)[number] | null = null;
    for (const hub of withMiles) {
      if (hub.roadMi < min || hub.roadMi > max) continue;
      if (!best || Math.abs(hub.roadMi - target) < Math.abs(best.roadMi - target)) best = hub;
    }
    if (best) {
      out.push({ haul, place: best.place, approxMi: Math.round(best.roadMi / 10) * 10 });
    }
  }
  return out;
}
