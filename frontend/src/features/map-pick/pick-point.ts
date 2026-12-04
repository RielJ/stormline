/**
 * The free checks on a point clicked in "Choose on map", made before any request. They only
 * catch the obvious misses (another continent, a lake); the server's reverse lookup rejects
 * the rest (no road within 5 km, northern Mexico inside these boxes).
 */

type Box = { south: number; west: number; north: number; east: number };

/** Rough boxes: the lower 48 with Canada, Alaska, Hawaii. */
const US_CA_BOXES: readonly Box[] = [
  { south: 24.4, west: -141.1, north: 83.5, east: -52.0 },
  { south: 51.0, west: -170.0, north: 72.0, east: -129.0 },
  { south: 18.5, west: -160.6, north: 22.6, east: -154.5 },
];

export type PickCheck = { ok: true } | { ok: false; message: string };

export function checkPickPoint({
  lat,
  lon,
  onWater,
}: {
  lat: number;
  lon: number;
  /** The basemap draws water under the click (`queryRenderedFeatures`). */
  onWater: boolean;
}): PickCheck {
  const inside = US_CA_BOXES.some(
    (b) => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east,
  );
  if (!inside) return { ok: false, message: "Pick a point in the US or Canada." };
  if (onWater) return { ok: false, message: "That's water. Pick a point on land." };
  return { ok: true };
}
