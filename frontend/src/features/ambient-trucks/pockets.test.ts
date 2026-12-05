import { expect, test, vi } from "vitest";

import { toWorld } from "./micro-trips.ts";
import {
  createPocketField,
  crossesPocket,
  generatePockets,
  paintZones,
  POCKET_AREA,
  type PocketPainter,
} from "./pockets.ts";

test("a seed always gives the same two to four pockets", () => {
  for (let seed = 0; seed < 50; seed++) {
    const pockets = generatePockets(seed);
    expect(pockets.length).toBeGreaterThanOrEqual(2);
    expect(pockets.length).toBeLessThanOrEqual(4);
    expect(generatePockets(seed)).toEqual(pockets);
  }
  expect(generatePockets(1)).not.toEqual(generatePockets(2));
});

test("pocket centres start inside the pocket area", () => {
  const [west, south, east, north] = POCKET_AREA;
  for (const pocket of generatePockets(4)) {
    const lons = pocket.grid.cells.map((c) => c.lon);
    const lats = pocket.grid.cells.map((c) => c.lat);
    const lon = (Math.min(...lons) + Math.max(...lons)) / 2;
    const lat = (Math.min(...lats) + Math.max(...lats)) / 2;
    expect(lon).toBeGreaterThan(west);
    expect(lon).toBeLessThan(east);
    expect(lat).toBeGreaterThan(south);
    expect(lat).toBeLessThan(north);
  }
});

test("each pocket image is painted once, however many frames are placed", () => {
  const painter = vi.fn<PocketPainter>(paintZones);
  const field = createPocketField({ seed: 8, still: false, painter });
  const count = generatePockets(8).length;
  expect(painter).toHaveBeenCalledTimes(count);
  for (let s = 0; s < 600; s += 0.25) field.frame(s);
  expect(painter).toHaveBeenCalledTimes(count);
  expect(field.pockets).toHaveLength(count);
});

test("the real painter paints visible Risk zones", () => {
  const [spec] = generatePockets(3);
  if (!spec) throw new Error("no pocket");
  const image = paintZones(spec.grid);
  expect(image).not.toBeNull();
  if (!image) return;
  expect(image.data.length).toBe(image.width * image.height * 4);
  let opaque = 0;
  for (let i = 3; i < image.data.length; i += 4) if ((image.data[i] ?? 0) > 0) opaque++;
  expect(opaque).toBeGreaterThan(0);
});

test("a drifting pocket moves its corners; a still one stays put", () => {
  const moving = createPocketField({ seed: 5, still: false });
  const a = moving.frame(10);
  const b = moving.frame(40);
  expect(b.map((f) => f.corners)).not.toEqual(a.map((f) => f.corners));

  const still = createPocketField({ seed: 5, still: true });
  expect(still.frame(40)).toEqual(still.frame(10));
  for (const frame of still.frame(10)) expect(frame.opacity).toBe(1);
});

test("a stretch through a pocket's core crosses it; one far away does not", () => {
  const field = createPocketField({ seed: 6, still: true });
  const frames = field.frame(0);
  const [first] = frames;
  if (!first) throw new Error("no pocket");
  const [nw, , se] = first.corners;
  const centre = toWorld([(nw[0] + se[0]) / 2, (nw[1] + se[1]) / 2]);
  expect(crossesPocket([centre], frames)).toBe(true);
  expect(crossesPocket([toWorld([-150, 10])], frames)).toBe(false);
});
