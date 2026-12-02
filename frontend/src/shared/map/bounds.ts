import type { LonLat } from "@/shared/api/types";

/** [[west, south], [east, north]] */
export type Bounds = [[number, number], [number, number]];

/** The bounding box of every position, or null when there are none. */
export function boundsOf(positions: Iterable<LonLat>): Bounds | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of positions) {
    if (lon < west) west = lon;
    if (lon > east) east = lon;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  if (west === Infinity) return null;
  return [
    [west, south],
    [east, north],
  ];
}
