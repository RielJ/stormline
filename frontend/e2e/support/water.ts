import type { Page } from "@playwright/test";

import { BLANK_STYLE } from "./app";

/** A lon/lat box. */
export type WaterBox = { west: number; south: number; east: number; north: number };

/** Lake Michigan, roughly: the box the water style draws as water. */
export const LAKE_MICHIGAN: WaterBox = { west: -88.0, south: 41.6, east: -84.8, north: 46.1 };

const TILE_URL = "https://water.e2e.test";
const EXTENT = 4096;

/**
 * The blank E2E style plus one vector source whose `water` source layer is `box`, so the
 * app's water probe (`queryRenderedFeatures` → `sourceLayer === "water"`) finds water there
 * as it does on the real basemap. Pass it to `openApp({ style })` after `routeWaterTiles`.
 */
export function waterStyle(): object {
  return {
    ...BLANK_STYLE,
    sources: { water: { type: "vector", tiles: [`${TILE_URL}/{z}/{x}/{y}.pbf`], maxzoom: 14 } },
    layers: [
      ...BLANK_STYLE.layers,
      {
        id: "water",
        type: "fill",
        source: "water",
        "source-layer": "water",
        paint: { "fill-color": "#aad3df" },
      },
    ],
  };
}

/** Answers `waterStyle`'s tile requests with Mapbox Vector Tiles holding `box` as water. */
export async function routeWaterTiles(page: Page, box: WaterBox = LAKE_MICHIGAN): Promise<void> {
  await page.route(`${TILE_URL}/**`, (route) => {
    const match = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(new URL(route.request().url()).pathname);
    if (!match) return route.abort();
    const [z, x, y] = match.slice(1).map(Number) as [number, number, number];
    return route.fulfill({
      contentType: "application/x-protobuf",
      body: waterTile(box, { z, x, y }),
    });
  });
}

/** Web Mercator in world units of 0..1, y down. */
function world(lon: number, lat: number): { x: number; y: number } {
  const sin = Math.sin((lat * Math.PI) / 180);
  return { x: (lon + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) };
}

/** One tile: `box` as a single polygon in a `water` layer, or no layer if it misses the tile. */
function waterTile(box: WaterBox, tile: { z: number; x: number; y: number }): Buffer {
  const scale = 2 ** tile.z;
  const nw = world(box.west, box.north);
  const se = world(box.east, box.south);
  const toTile = (value: number, origin: number) => Math.round((value * scale - origin) * EXTENT);
  const clamp = (v: number) => Math.min(EXTENT + 64, Math.max(-64, v));
  const left = toTile(nw.x, tile.x);
  const top = toTile(nw.y, tile.y);
  const right = toTile(se.x, tile.x);
  const bottom = toTile(se.y, tile.y);
  if (right <= 0 || left >= EXTENT || bottom <= 0 || top >= EXTENT) return Buffer.alloc(0);
  const [x0, y0, x1, y1] = [clamp(left), clamp(top), clamp(right), clamp(bottom)];
  // Clockwise on screen (y down), as the MVT spec wants an exterior ring.
  const geometry = [
    command(1, 1),
    zigzag(x0),
    zigzag(y0),
    command(2, 3),
    zigzag(x1 - x0),
    zigzag(0),
    zigzag(0),
    zigzag(y1 - y0),
    zigzag(x0 - x1),
    zigzag(0),
    command(7, 1),
  ];
  const feature = [
    ...field(3, 0),
    ...varint(3), // POLYGON
    ...lengthDelimited(4, geometry.flatMap(varint)),
  ];
  const layer = [
    ...field(15, 0),
    ...varint(2), // version
    ...lengthDelimited(1, [...Buffer.from("water")]),
    ...lengthDelimited(2, feature),
    ...field(5, 0),
    ...varint(EXTENT),
  ];
  return Buffer.from(lengthDelimited(3, layer));
}

function command(id: number, count: number): number {
  return (id & 0x7) | (count << 3);
}

function zigzag(n: number): number {
  return (n << 1) ^ (n >> 31);
}

function varint(n: number): number[] {
  const bytes: number[] = [];
  let rest = n >>> 0;
  while (rest > 0x7f) {
    bytes.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  bytes.push(rest);
  return bytes;
}

function field(number: number, wireType: 0 | 2): number[] {
  return varint((number << 3) | wireType);
}

function lengthDelimited(number: number, bytes: number[]): number[] {
  return [...field(number, 2), ...varint(bytes.length), ...bytes];
}
