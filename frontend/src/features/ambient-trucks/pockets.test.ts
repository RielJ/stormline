import { expect, test, vi } from "vitest";

import type { ZoneBounds } from "@/features/heatmap/risk-zones";
import { createRandom } from "./fleet.ts";
import { toLonLat, toWorld } from "./micro-trips.ts";
import { POCKET_COLOURS } from "./pocket-colours.ts";
import {
  blob,
  createPocketField,
  crossesPocket,
  GAP,
  generatePockets,
  MAX_SEVERE,
  MAX_STRONG,
  MIN_SIZE,
  paintZones,
  PROFILES,
  RELAXED_SHARE,
  RETRY_S,
  SHAPE_POOL,
  SIZE,
  type PocketFrame,
  type PocketImage,
  type PocketPainter,
  type ProfileName,
  type WaterCheck,
} from "./pockets.ts";

/** The landing's view of the continental US, and views elsewhere. */
const US: ZoneBounds = [-125, 25, -65, 50];
/** The US view panned east: the same width, so the same scale. */
const US_EAST: ZoneBounds = [-95, 25, -35, 50];
const EUROPE: ZoneBounds = [-5, 40, 25, 57];
const CITY: ZoneBounds = [-105.2, 38.6, -104.4, 39.0];

/** A painter that costs nothing, for tests that place many pockets. */
const cheap: PocketPainter = () => ({
  width: 1,
  height: 1,
  data: new Uint8ClampedArray(4),
  bounds: [-1, -1, 1, 1],
});

const fieldOf = (seed: number, still: boolean, painter: PocketPainter = cheap) =>
  createPocketField({ seed, still, painter });

const viewWidthOf = (view: ZoneBounds) => toWorld([view[2], 0]).x - toWorld([view[0], 0]).x;

function box({ corners }: PocketFrame) {
  const [nw, , se] = corners;
  return { west: nw[0], north: nw[1], east: se[0], south: se[1] };
}

function centre(frame: PocketFrame): [number, number] {
  const b = box(frame);
  return [(b.west + b.east) / 2, (b.south + b.north) / 2];
}

/** The painted blob: its centre and half-size in world units. */
function blobOf(frame: PocketFrame) {
  const [nw, , se] = frame.corners;
  const a = toWorld(nw);
  const b = toWorld(se);
  const w = (b.x - a.x) * frame.share.x;
  const h = (b.y - a.y) * frame.share.y;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, width: w, radius: Math.max(w, h) / 2 };
}

function inside([lon, lat]: [number, number], [west, south, east, north]: ZoneBounds): boolean {
  return lon > west && lon < east && lat > south && lat < north;
}

/** The pockets on show in a frame set. */
const visible = (frames: readonly PocketFrame[]) => frames.filter((f) => f.shown);

test("a seed always gives the same five to seven pockets", () => {
  for (let seed = 0; seed < 50; seed++) {
    const pockets = generatePockets(seed);
    expect(pockets.length).toBeGreaterThanOrEqual(5);
    expect(pockets.length).toBeLessThanOrEqual(7);
    expect(generatePockets(seed)).toEqual(pockets);
  }
  expect(generatePockets(1)).not.toEqual(generatePockets(2));
});

test("pockets appear in whatever the map shows, outside the US too", () => {
  for (const view of [US, EUROPE, CITY]) {
    const field = fieldOf(4, true);
    for (const frame of field.frame(0, view)) expect(inside(centre(frame), view)).toBe(true);
  }
});

test("a pocket's outer edge spans 5 to 20 per cent of the view, at any zoom", () => {
  for (const view of [US, CITY]) {
    const field = fieldOf(9, true);
    for (const frame of visible(field.frame(0, view))) {
      const share = blobOf(frame).width / viewWidthOf(view);
      expect(share).toBeGreaterThanOrEqual(MIN_SIZE - 1e-6);
      expect(share).toBeLessThanOrEqual(SIZE[1] + 1e-6);
      expect(share).toBeLessThan(0.22);
    }
  }
});

test("sizes are drawn afresh each cycle and span at least a 2.5x range", () => {
  const widths: number[] = [];
  for (let seed = 0; seed < 20; seed++) {
    const field = fieldOf(seed, false);
    const last = new Map<number, PocketImage>();
    for (let s = 0; s <= 600; s += 5) {
      for (const frame of visible(field.frame(s, US))) {
        // One sample per cycle: the frame where a pocket's image changed (images are pooled).
        if (!frame.image || last.get(frame.id) === frame.image) continue;
        last.set(frame.id, frame.image);
        widths.push(blobOf(frame).width / viewWidthOf(US));
      }
    }
  }
  expect(widths.length).toBeGreaterThan(100);
  const [min, max] = [Math.min(...widths), Math.max(...widths)];
  expect(min).toBeGreaterThanOrEqual(MIN_SIZE - 1e-6);
  expect(max).toBeLessThanOrEqual(SIZE[1] + 1e-6);
  expect(max / min).toBeGreaterThanOrEqual(2.5);
  // Mostly small: the median sits in the lower third of the range.
  const median = widths.toSorted((a, b) => a - b)[Math.floor(widths.length / 2)] ?? 0;
  expect(median).toBeLessThan(0.14);
});

test("a pocket the camera leaves behind starts again in the new view", () => {
  for (const still of [true, false]) {
    const field = fieldOf(2, still);
    field.frame(10, US);
    for (const frame of field.frame(11, EUROPE)) expect(inside(centre(frame), EUROPE)).toBe(true);
  }
});

test("a moving pocket starts its next cycle somewhere new, fading in", () => {
  const field = fieldOf(3, false);
  const [spec] = field.pockets.map((p) => p.spec);
  if (!spec) throw new Error("no pocket");
  const first = field.frame(0, US)[0];
  if (!first) throw new Error("no frame");
  // Step through one whole cycle; the restart is the frame that jumps instead of drifting.
  let previous = first;
  let restart: PocketFrame | undefined;
  for (let s = 0.25; s <= spec.cycleS + 1 && !restart; s += 0.25) {
    const next = field.frame(s, US)[0];
    if (!next) throw new Error("no frame");
    const [a, b] = [centre(previous), centre(next)];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.5) restart = next;
    previous = next;
  }
  if (!restart) throw new Error("no restart within one cycle");
  expect(centre(restart)).not.toEqual(centre(first));
  // At most a step into its fade-in (an ease-out, so it rises fast).
  expect(restart.opacity).toBeLessThan(0.5);
});

test("a pocket is painted only when it starts a cycle, never per frame", () => {
  const painter = vi.fn<PocketPainter>(cheap);
  const field = createPocketField({ seed: 8, still: false, painter });
  const count = generatePockets(8).length;
  const images = new Set<PocketImage | null>();
  const collect = (frames: readonly PocketFrame[]) => frames.forEach((f) => images.add(f.image));
  collect(field.frame(0, US));
  expect(painter).toHaveBeenCalledTimes(count);
  // The same instant again, however often: no repaint.
  for (let k = 0; k < 20; k++) collect(field.frame(0, US));
  expect(painter).toHaveBeenCalledTimes(count);
  // Still pockets only restart when the camera leaves them: ten minutes in one view, no repaint.
  const calm = vi.fn<PocketPainter>(cheap);
  const still = createPocketField({ seed: 8, still: true, painter: calm });
  for (let s = 0; s < 600; s += 0.25) still.frame(s, US);
  expect(calm).toHaveBeenCalledTimes(count);
  // Over many cycles and pans, images come from a pool (a profile and an outline each, painted
  // on first use): every image shown was painted, and never more than the pool holds.
  for (let s = 0.25; s < 600; s += 0.25) collect(field.frame(s, s < 300 ? US : EUROPE));
  images.delete(null);
  expect(painter.mock.calls.length).toBe(images.size);
  expect(painter.mock.calls.length).toBeLessThanOrEqual(PROFILES.length * SHAPE_POOL);
  // Later cycles reuse the pool: a quiet stretch of many restarts paints nothing.
  const settled = painter.mock.calls.length;
  for (let s = 600; s < 1800; s += 0.25) field.frame(s, US);
  expect(painter.mock.calls.length).toBeLessThanOrEqual(PROFILES.length * SHAPE_POOL);
  expect(painter.mock.calls.length - settled).toBeLessThan(settled);
  expect(field.pockets).toHaveLength(count);
});

/** How many painted pixels of each Risk colour (low to no travel) an image has. */
function levelCounts(image: PocketImage): number[] {
  const counts = [0, 0, 0, 0, 0];
  for (let i = 0; i < image.data.length; i += 4) {
    if ((image.data[i + 3] ?? 0) === 0) continue;
    POCKET_COLOURS.forEach(([r, g, b], level) => {
      const close = (v: number, c: number) => Math.abs((image.data[v] ?? 0) - c) <= 2;
      if (close(i, r) && close(i + 1, g) && close(i + 2, b)) counts[level]!++;
    });
  }
  return counts;
}

/** The Risk colours (indexes) each profile may show: green only, up to yellow, orange, red. */
const LEVELS: Record<ProfileName, number> = { calm: 0, mild: 1, strong: 2, severe: 3 };

function expectOnlyUpTo(image: PocketImage, top: number) {
  const counts = levelCounts(image);
  // The top colour is really there, and nothing above it.
  expect(counts[top]).toBeGreaterThan(100);
  for (let level = top + 1; level < counts.length; level++) expect(counts[level]).toBe(0);
  // Every colour up to the top shows too: the profile fades from its core to a green rim.
  for (let level = 0; level <= top; level++) expect(counts[level]).toBeGreaterThan(0);
}

test("each intensity profile paints only its own colours", () => {
  for (const profile of PROFILES) {
    for (let seed = 1; seed <= 3; seed++) {
      const image = paintZones(blob(createRandom(seed), profile));
      if (!image) throw new Error("no image");
      expect(image.data.length).toBe(image.width * image.height * 4);
      expectOnlyUpTo(image, LEVELS[profile.name]);
    }
  }
});

test("a field's pockets show the colours of the profile they report", () => {
  const field = createPocketField({ seed: 3, still: true });
  const frames = visible(field.frame(0, US));
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames) {
    if (!frame.image) throw new Error("no image");
    expectOnlyUpTo(frame.image, LEVELS[frame.profile]);
  }
});

test("over seeds all four profiles appear, and a restart can change a pocket's profile", () => {
  const seen = new Set<ProfileName>();
  let changed = false;
  for (let seed = 0; seed < 20; seed++) {
    const field = fieldOf(seed, false);
    const profiles = new Map<number, Set<ProfileName>>();
    for (let s = 0; s <= 900; s += 2) {
      for (const frame of visible(field.frame(s, US))) {
        seen.add(frame.profile);
        const set = profiles.get(frame.id) ?? new Set<ProfileName>();
        set.add(frame.profile);
        profiles.set(frame.id, set);
      }
    }
    changed ||= [...profiles.values()].some((set) => set.size > 1);
  }
  expect([...seen].toSorted()).toEqual(["calm", "mild", "severe", "strong"]);
  expect(changed).toBe(true);
});

test("calm and mild are the usual look; strong and severe are rare", () => {
  const counts: Record<ProfileName, number> = { calm: 0, mild: 0, strong: 0, severe: 0 };
  for (let seed = 0; seed < 20; seed++) {
    const field = fieldOf(seed, false);
    // Images are shared from a pool: a pocket's change of image marks a new cycle.
    const last = new Map<number, PocketImage>();
    for (let s = 0; s <= 900; s += 2) {
      for (const frame of visible(field.frame(s, US))) {
        if (!frame.image || last.get(frame.id) === frame.image) continue;
        last.set(frame.id, frame.image);
        counts[frame.profile]++;
      }
    }
  }
  const total = counts.calm + counts.mild + counts.strong + counts.severe;
  expect((counts.calm + counts.mild) / total).toBeGreaterThan(0.7);
  expect(counts.severe / total).toBeLessThan(0.1);
  // Neighbours take different profiles, so calm falls a little short of its 45% weight.
  expect(counts.calm / total).toBeGreaterThan(0.3);
  // The caps and the weights keep strong and severe to a minority of the looks.
  expect((counts.strong + counts.severe) / total).toBeLessThan(0.25);
  expect(counts.calm).toBeGreaterThan(counts.strong);
});

test("a view shows at most one severe and two strong-or-severe pockets, across seeds and cycles", () => {
  for (let seed = 0; seed < 20; seed++) {
    for (const still of [false, true]) {
      const field = fieldOf(seed, still);
      for (let s = 0; s <= 600; s += 3) {
        const shown = visible(field.frame(s, s < 300 ? US : US_EAST));
        const severe = shown.filter((f) => f.profile === "severe").length;
        const strong = shown.filter((f) => f.profile === "strong").length;
        expect(severe).toBeLessThanOrEqual(MAX_SEVERE);
        expect(severe + strong).toBeLessThanOrEqual(MAX_STRONG);
      }
    }
  }
});

test("a drifting pocket moves its corners; a still one stays put", () => {
  const moving = fieldOf(5, false);
  const a = moving.frame(10, US);
  const b = moving.frame(12, US);
  expect(b.map((f) => f.corners)).not.toEqual(a.map((f) => f.corners));

  const still = fieldOf(5, true);
  expect(still.frame(40, US)).toEqual(still.frame(10, US));
  for (const frame of visible(still.frame(10, US))) expect(frame.opacity).toBe(1);
});

test("a stretch through a pocket's core crosses it; one far away does not", () => {
  const field = fieldOf(6, true);
  const frames = field.frame(0, US);
  const [first] = frames;
  if (!first) throw new Error("no pocket");
  expect(crossesPocket([toWorld(centre(first))], frames)).toBe(true);
  expect(crossesPocket([toWorld([-150, 10])], frames)).toBe(false);
});

/** The lower-left of each view, like the landing hero's text over the US. */
function lowerLeft([west, south, east, north]: ZoneBounds): ZoneBounds {
  return [
    west + (east - west) * 0.04,
    south + (north - south) * 0.07,
    west + (east - west) * 0.45,
    south + (north - south) * 0.55,
  ];
}

function overlapsBounds(frame: PocketFrame, [west, south, east, north]: ZoneBounds): boolean {
  const b = box(frame);
  return b.west < east && west < b.east && b.south < north && south < b.north;
}

test("no pocket is ever placed over an area to avoid, through cycles, drift and camera moves", () => {
  for (let seed = 0; seed < 12; seed++) {
    for (const still of [false, true]) {
      const field = fieldOf(seed, still);
      let shown = 0;
      let frames = 0;
      // Pan between views and back, and run through several cycles of every pocket.
      for (let s = 0; s <= 600; s += 0.5) {
        const view = s < 200 ? US : s < 400 ? EUROPE : CITY;
        const avoid = lowerLeft(view);
        for (const frame of field.frame(s, view, { avoid: [avoid] })) {
          frames++;
          if (frame.opacity === 0) continue;
          shown++;
          expect(overlapsBounds(frame, avoid)).toBe(false);
        }
      }
      // Avoiding never comes from hiding everything: the rest of the view has room.
      expect(shown / frames).toBeGreaterThan(0.5);
    }
  }
});

test("a pocket under a newly avoided area starts again elsewhere; one with no room stays hidden", () => {
  const field = fieldOf(4, true);
  const first = visible(field.frame(0, US))[0];
  if (!first) throw new Error("no pocket");
  const b = box(first);
  const under: ZoneBounds = [b.west, b.south, b.east, b.north];
  const moved = field.frame(0.25, US, { avoid: [under] }).find((f) => f.id === first.id);
  if (!moved) throw new Error("no pocket");
  if (moved.shown) {
    expect(overlapsBounds(moved, under)).toBe(false);
    expect(moved.opacity).toBe(1);
  }

  // The whole view to avoid: every pocket waits hidden, then shows once there is room.
  const full = field.frame(0.5, US, { avoid: [US] });
  expect(full.every((frame) => frame.opacity === 0)).toBe(true);
  const back = visible(field.frame(0.5 + RETRY_S, US, {}));
  expect(back.length).toBeGreaterThan(0);
  expect(back.every((frame) => frame.opacity === 1)).toBe(true);
});

/** A fake map: water east of `coast` degrees of longitude. */
const sea =
  (coast: number): WaterCheck =>
  (lon) =>
    lon > coast;

/** A fake map that is sea except for one small island. */
const island =
  (lon0: number, lat0: number, radiusDeg: number): WaterCheck =>
  (lon, lat) =>
    Math.hypot(lon - lon0, lat - lat0) > radiusDeg;

/**
 * The share of the blob (an ellipse inside the image box) that lies on land, on a finer
 * 9 x 9 grid than the field samples, and whether its centre does.
 */
function landUnder(frame: PocketFrame, isWater: WaterCheck) {
  const [nw, , se] = frame.corners;
  const a = toWorld(nw);
  const b = toWorld(se);
  const at = (u: number, v: number) =>
    toLonLat({
      x: (a.x + b.x) / 2 + (u * frame.share.x * (b.x - a.x)) / 2,
      y: (a.y + b.y) / 2 + (v * frame.share.y * (b.y - a.y)) / 2,
    });
  let land = 0;
  let all = 0;
  for (let v = -0.8; v <= 0.81; v += 0.2) {
    for (let u = -0.8; u <= 0.81; u += 0.2) {
      if (u * u + v * v > 1) continue;
      all++;
      if (!isWater(...at(u, v))) land++;
    }
  }
  return { centre: !isWater(...at(0, 0)), share: land / all };
}

test("pockets sit on land: centre and most of the blob, through cycles and drift", () => {
  // Europe's view with its east half sea.
  const isWater = sea(10);
  for (let seed = 0; seed < 8; seed++) {
    for (const still of [false, true]) {
      const field = fieldOf(seed, still);
      let shown = 0;
      for (let s = 0; s <= 300; s += 1) {
        for (const frame of visible(field.frame(s, EUROPE, { isWater }))) {
          if (frame.opacity === 0) continue;
          shown++;
          const land = landUnder(frame, isWater);
          expect(land.centre).toBe(true);
          // The field samples its own 37-point grid, and a pocket drifts along the coast over its
          // cycle; the relaxed tier only asks RELAXED_SHARE of the inner blob. Never mostly sea.
          expect(land.share).toBeGreaterThanOrEqual(RELAXED_SHARE - 0.1);
        }
      }
      expect(shown).toBeGreaterThan(0);
    }
  }
});

test("an all-sea view hides every pocket; they come back once land is in view", () => {
  const field = fieldOf(4, true);
  expect(field.frame(0, US, { isWater: () => true }).every((f) => f.opacity === 0)).toBe(true);
  // Still all sea: hidden pockets look again, find nothing, stay hidden.
  const later = field.frame(RETRY_S, US, { isWater: () => true });
  expect(later.every((f) => f.opacity === 0)).toBe(true);
  // Land in view: the pockets that fit come back (fewer is fine, never none).
  const back = visible(field.frame(2 * RETRY_S, US, { isWater: () => false }));
  expect(back.length).toBeGreaterThan(0);
  expect(back.every((f) => f.opacity === 1)).toBe(true);
});

test("off-map samples (null) don't count against a pocket", () => {
  const field = fieldOf(4, true);
  // Everything is off the map but the centre's own land: a pocket at the view's edge.
  const frames = visible(field.frame(0, US, { isWater: () => null }));
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every((f) => f.opacity === 1)).toBe(true);
});

test("while the water is not known yet, pockets wait hidden instead of placing blindly", () => {
  const field = fieldOf(4, true);
  const unknown: WaterCheck = () => undefined;
  expect(field.frame(0, US, { isWater: unknown }).every((f) => f.opacity === 0)).toBe(true);
  const known = visible(field.frame(RETRY_S, US, { isWater: () => false }));
  expect(known.length).toBeGreaterThan(0);
  expect(known.every((f) => f.opacity === 1)).toBe(true);
});

test("water is checked only when a pocket is placed or the camera moved, not every frame", () => {
  const field = fieldOf(4, true);
  const isWater = vi.fn<WaterCheck>(() => false);
  field.frame(0, US, { isWater, waterVersion: 0 });
  expect(isWater).toHaveBeenCalled();
  isWater.mockClear();
  for (let s = 0.25; s < 10; s += 0.25) field.frame(s, US, { isWater, waterVersion: 0 });
  expect(isWater).not.toHaveBeenCalled();
  // The camera moved: one check per pocket, then quiet again.
  field.frame(10, US, { isWater, waterVersion: 1 });
  expect(isWater).toHaveBeenCalled();
  isWater.mockClear();
  field.frame(10.25, US, { isWater, waterVersion: 1 });
  expect(isWater).not.toHaveBeenCalled();
});

test("a pocket found over the sea after the camera moves starts again on land", () => {
  const field = fieldOf(4, true);
  const first = visible(field.frame(0, US, { isWater: () => false, waterVersion: 0 }))[0];
  if (!first) throw new Error("no pocket");
  // Now everything east of the first pocket's centre is sea: half its blob is over water.
  const coast = centre(first)[0];
  const isWater = sea(coast);
  const frames = field.frame(0.25, US, { isWater, waterVersion: 1 });
  for (const frame of visible(frames)) expect(landUnder(frame, isWater).centre).toBe(true);
  const moved = frames.find((f) => f.id === first.id);
  if (!moved) throw new Error("no pocket");
  expect(centre(moved)).not.toEqual(centre(first));
  // On land west of the coast, or hidden if the land left has no room for it.
  if (moved.shown) expect(centre(moved)[0]).toBeLessThan(coast);
});

/**
 * A fake archipelago: three thin north-south island strips in open sea, 0.6 degrees wide: no
 * more than the smallest pocket (0.5 degrees in this 10 degree view), so only the relaxed
 * land rule (inner 70% of the blob) can place one.
 */
const STRIPS = [120, 122.5, 125];
const archipelago: WaterCheck = (lon) => !STRIPS.some((x) => Math.abs(lon - x) <= 0.3);
const PHILIPPINES: ZoneBounds = [118, 8, 128, 18];

test("an archipelago of thin islands still gets pockets, every centre on land; open sea gets none", () => {
  for (let seed = 0; seed < 10; seed++) {
    for (const still of [false, true]) {
      const field = fieldOf(seed, still);
      let most = 0;
      for (let s = 0; s <= 300; s += 1) {
        const frames = visible(field.frame(s, PHILIPPINES, { isWater: archipelago }));
        most = Math.max(most, frames.length);
        for (const frame of frames) {
          expect(archipelago(...centre(frame))).toBe(false);
          // Small pockets: well under the strict size, and a short drift keeps them on the strip.
          expect(blobOf(frame).width / viewWidthOf(PHILIPPINES)).toBeLessThanOrEqual(
            SIZE[1] + 1e-6,
          );
        }
        expectApart(
          field.frame(s, PHILIPPINES, { isWater: archipelago }),
          viewWidthOf(PHILIPPINES),
          GAP,
        );
      }
      expect(most).toBeGreaterThanOrEqual(2);
      const sea = fieldOf(seed, still);
      for (let s = 0; s <= 30; s += 1)
        expect(visible(sea.frame(s, PHILIPPINES, { isWater: () => true }))).toHaveLength(0);
    }
  }
});

/** Every pair of visible pockets keeps its distance: `gap` (share of the view) between edges. */
function expectApart(frames: readonly PocketFrame[], viewWidth: number, gap: number) {
  const blobs = visible(frames).map(blobOf);
  for (const [i, a] of blobs.entries()) {
    for (const b of blobs.slice(i + 1)) {
      const apart = Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius;
      expect(apart).toBeGreaterThanOrEqual(gap * viewWidth - 1e-6);
    }
  }
}

test("visible pockets never touch, halo included, across seeds, cycles and pans", () => {
  const width = viewWidthOf(US);
  for (let seed = 0; seed < 16; seed++) {
    for (const still of [false, true]) {
      const field = fieldOf(seed, still);
      for (let s = 0; s <= 600; s += 1) {
        // Pans keep the zoom: the gap is a share of the same view width.
        const view = s < 150 ? US : s < 300 ? US_EAST : s < 450 ? US : US_EAST;
        expectApart(field.frame(s, view), width, GAP);
      }
    }
  }
});

test("pockets never touch on land that is fragmented either", () => {
  const width = viewWidthOf(US);
  // Land is a few islands: pockets crowd the few places that fit.
  const isWater: WaterCheck = (lon, lat) =>
    ![-110, -95, -80].some((lon0) => Math.hypot(lon - lon0, lat - 38) < 7);
  for (let seed = 0; seed < 10; seed++) {
    for (const still of [false, true]) {
      const field = fieldOf(seed, still);
      for (let s = 0; s <= 400; s += 1) expectApart(field.frame(s, US, { isWater }), width, GAP);
    }
  }
});

test("with room for one pocket only, at most one is visible", () => {
  let shownEver = 0;
  for (let seed = 0; seed < 12; seed++) {
    for (const still of [false, true]) {
      const field = fieldOf(seed, still);
      // A 1.8 degree island in a 60 degree view: its centres are under 3.7 degrees apart, but
      // the smallest pockets (3 degrees wide) need 5.4 between centres, so never two.
      const isWater = island(-95, 38, 1.8);
      for (let s = 0; s <= 400; s += 1) {
        const shown = visible(field.frame(s, US, { isWater }));
        expect(shown.length).toBeLessThanOrEqual(1);
        shownEver += shown.length;
      }
    }
  }
  expect(shownEver).toBeGreaterThan(0);
});

test("while frozen, a frame relocates and repaints nothing and asks no water", () => {
  for (const still of [false, true]) {
    const painter = vi.fn<PocketPainter>(cheap);
    const field = createPocketField({ seed: 6, still, painter });
    const isWater = vi.fn<WaterCheck>(() => false);
    const first = field.frame(0, US, { isWater, waterVersion: 0 });
    painter.mockClear();
    isWater.mockClear();
    // The camera is on its way to Europe, for many cycles' time: nothing is decided.
    const frozen = (s: number) =>
      field.frame(s, EUROPE, { isWater, waterVersion: 5, frozen: true });
    for (let s = 1; s < 400; s += 1) {
      const frames = frozen(s);
      expect(frames.map((f) => f.image)).toEqual(first.map((f) => f.image));
      expect(frames.map((f) => f.profile)).toEqual(first.map((f) => f.profile));
    }
    expect(isWater).not.toHaveBeenCalled();
    expect(painter).not.toHaveBeenCalled();
    if (still) expect(frozen(500).map((f) => f.corners)).toEqual(first.map((f) => f.corners));
    // Settled: the same frame, no longer frozen, decides again (the pockets left behind move).
    const after = field.frame(500, EUROPE, { isWater, waterVersion: 5 });
    for (const frame of visible(after)) expect(inside(centre(frame), EUROPE)).toBe(true);
  }
});
