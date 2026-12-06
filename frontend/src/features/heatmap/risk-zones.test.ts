// Unit tests for the smooth risk zones. Expected values are worked
// by hand from the v6 prototype's numbers: zone alpha 0.13 (Low) and 0.3 (Moderate), a
// 0.7 contour alpha, a margin of one cell west and south of the outermost cells' corners
// and two cells east and north of their south-west corners.
import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { HeatmapResponse } from "@/shared/api/types";
import { buildRiskZones, crossFade, type RiskZones, type ZoneColours } from "./risk-zones.ts";

const LOW = [22, 163, 74] as const;
const MODERATE = [234, 179, 8] as const;
const COLOURS: ZoneColours = [LOW, MODERATE, [249, 115, 22], [220, 38, 38], [147, 51, 234]];

type Grid = Pick<HeatmapResponse, "cell_deg" | "cells" | "risk">;

/**
 * A `rows` × `cols` block of cells of `cellDeg` whose south-west cell has its south-west
 * corner at (`south`, `west`). `level(row, col, hour)` gives each cell's risk value.
 */
function block(opts: {
  rows: number;
  cols: number;
  cellDeg?: number;
  south?: number;
  west?: number;
  hours?: number;
  level: (row: number, col: number, hour: number) => number;
}): Grid {
  const { rows, cols, cellDeg = 0.25, south = 40, west = -100, hours = 1, level } = opts;
  const cells: Grid["cells"] = [];
  const at: [number, number][] = [];
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      cells.push({ lat: south + (row + 0.5) * cellDeg, lon: west + (col + 0.5) * cellDeg });
      at.push([row, col]);
    }
  const risk = Array.from({ length: hours }, (_, hour) =>
    at.map(([row, col]) => level(row, col, hour)),
  );
  return { cell_deg: cellDeg, cells, risk };
}

function zonesOf(grid: Grid): RiskZones {
  const zones = buildRiskZones(grid, COLOURS);
  assert.ok(zones, "the grid has cells, so it has zones");
  return zones;
}

/** Web Mercator y, the image's row spacing. */
const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/** The RGBA of the image pixel over a place. */
function pixelAt(zones: RiskZones, image: Uint8ClampedArray, lon: number, lat: number) {
  const [west, south, east, north] = zones.bounds;
  const x = Math.floor(((lon - west) / (east - west)) * zones.width);
  const yNorth = mercatorY(north);
  const y = Math.floor(((yNorth - mercatorY(lat)) / (yNorth - mercatorY(south))) * zones.height);
  const at = (y * zones.width + x) * 4;
  return [...image.subarray(at, at + 4)];
}

describe("buildRiskZones bounds", () => {
  test("span the cells' edges plus one cell west and south and 1.5 cells east and north", () => {
    // Centres at lon -100.125 / -99.875 and lat 40.125 / 40.375: the cells' edges are
    // -100.25..-99.75 and 40..40.5. v6 pads the south-west corners -100.25..-100 and 40..40.25
    // by one cell before and two cells after: -100.5..-99.5 and 39.75..40.75.
    const zones = zonesOf(block({ rows: 2, cols: 2, west: -100.25, level: () => 0 }));
    assert.deepEqual(zones.bounds, [-100.5, 39.75, -99.5, 40.75]);
  });

  test("use the response's cell size, not 0.25°", () => {
    // One 0.5° cell centred at (40.25, -99.75): south-west corner (40, -100).
    const zones = zonesOf(block({ rows: 1, cols: 1, cellDeg: 0.5, level: () => 0 }));
    assert.deepEqual(zones.bounds, [-100.5, 39.5, -99, 41]);
  });

  test("a wide Corridor is 720 px wide, its rows spaced in Web Mercator", () => {
    // One row of 8 cells: bounds -100.25..-97.75 (2.5°) by 39.75..40.5. The height is
    // 720 × (mercY(40.5) − mercY(39.75)) / 2.5° in radians = 282.49, worked separately.
    const zones = zonesOf(block({ rows: 1, cols: 8, level: () => 0 }));
    assert.deepEqual([zones.width, zones.height], [720, 282]);
  });

  test("a tall Corridor is 720 px high, so no image is larger than 720 × 720", () => {
    // One column of 4 cells: bounds -100.25..-99.5 (0.75°) by 39.75..41.25. At 720 px wide
    // it would be 1893.86 px high; capped at 720 high it is 720 × 720 / 1893.86 = 273.73 wide.
    const zones = zonesOf(block({ rows: 4, cols: 1, level: () => 0 }));
    assert.deepEqual([zones.width, zones.height], [274, 720]);
  });

  test("are absent for a Heatmap with no cells", () => {
    assert.equal(buildRiskZones({ cell_deg: 0.25, cells: [], risk: [[]] }, COLOURS), null);
  });
});

describe("buildRiskZones colours", () => {
  test("a calm area paints Low's faint green at alpha 0.13 where it is fully covered", () => {
    const zones = zonesOf(block({ rows: 7, cols: 7, level: () => 0 }));
    const image = zones.paint(0);
    // The middle of the block: 0.13 × 255 = 33.15.
    assert.deepEqual(pixelAt(zones, image, -100 + 3.5 * 0.25, 40 + 3.5 * 0.25), [...LOW, 33]);
    // Just past the block's east edge the coverage fades, so the tint is fainter but there.
    const [, , , fading] = pixelAt(zones, image, -100 + 7 * 0.25 + 0.06, 40 + 3.5 * 0.25);
    assert.ok(fading! > 0 && fading! < 33, `alpha ${fading} fades between 0 and 33`);
    // Far outside the Corridor nothing is painted.
    assert.equal(pixelAt(zones, image, -100 - 0.2, 40 - 0.2)[3], 0);
  });

  test("a Low/Moderate edge draws a darker contour between the two tints", () => {
    // West half Low, east half Moderate; the boundary is at lon -99.
    const zones = zonesOf(block({ rows: 7, cols: 8, level: (_r, col) => (col < 4 ? 0 : 1) }));
    const image = zones.paint(0);
    const lat = 40 + 3.5 * 0.25;
    // Deep inside each side: its level's colour at its zone alpha (0.3 × 255 = 76.5).
    // The centres of columns 1 and 6, 0.375° from the boundary and from the block's edges.
    assert.deepEqual(pixelAt(zones, image, -99.625, lat), [...LOW, 33]);
    const moderate = pixelAt(zones, image, -98.375, lat);
    assert.deepEqual(moderate.slice(0, 3), [...MODERATE]);
    assert.ok(moderate[3] === 76 || moderate[3] === 77, `Moderate alpha ${moderate[3]}`);
    // Across the boundary, the strongest pixel is the contour: alpha up to 0.7 × 255 = 178,
    // in Moderate darkened by up to 30 %, so its green is below both Low's and Moderate's.
    let contour = [0, 0, 0, 0];
    for (let lon = -99.3; lon <= -98.7; lon += 0.002) {
      const pixel = pixelAt(zones, image, lon, lat);
      if (pixel[3]! > contour[3]!) contour = pixel;
    }
    assert.ok(contour[3]! >= 150, `contour alpha ${contour[3]} is near 178`);
    assert.ok(contour[1]! < LOW[1], `contour green ${contour[1]} is darker than Low's`);
    assert.ok(contour[0]! < MODERATE[0], `contour red ${contour[0]} is darker than Moderate's`);
  });

  test("an Unknown cell paints nothing, and does not count as Low", () => {
    // The middle cell of a 5 × 5 Low block is Unknown at hour 0 and Low at hour 1.
    const zones = zonesOf(
      block({
        rows: 5,
        cols: 5,
        hours: 2,
        level: (r, c, h) => (r === 2 && c === 2 && h === 0 ? -1 : 0),
      }),
    );
    const middle = [-100 + 2.5 * 0.25, 40 + 2.5 * 0.25] as const;
    assert.equal(pixelAt(zones, zones.paint(0), ...middle)[3], 0);
    assert.deepEqual(pixelAt(zones, zones.paint(1), ...middle), [...LOW, 33]);
  });

  test("an hour whose cells are all Unknown paints nothing", () => {
    const zones = zonesOf(block({ rows: 5, cols: 5, level: () => -1 }));
    assert.ok(zones.paint(0).every((byte) => byte === 0));
  });
});

/** The alpha of one zone pixel of alpha `a` in both hours, drawn as `crossFade` says. */
function composite(hour: number, a: number): number {
  const { base, over, baseOpacity, overOpacity } = crossFade(hour);
  const top = over === base ? 0 : a * overOpacity;
  return top + a * baseOpacity * (1 - top);
}

describe("crossFade", () => {
  test("at a whole hour shows that hour alone", () => {
    assert.deepEqual(crossFade(0), { base: 0, over: 1, baseOpacity: 1, overOpacity: 0 });
  });

  test("half way shows both hours at half opacity", () => {
    assert.deepEqual(crossFade(0.5), { base: 0, over: 1, baseOpacity: 0.5, overOpacity: 0.5 });
  });

  test("a zone in both hours keeps its strength through playback, with no jump at the hour", () => {
    // Stacking the next hour on the full current one made a zone up to 1.9 times as strong
    // just before the hour, then dropped back: a flicker every playback hour.
    for (const a of [0.13, 0.3, 0.6]) {
      for (const hour of [3.25, 3.5, 3.75, 3.999]) {
        const alpha = composite(hour, a);
        assert.ok(alpha <= a + 1e-9, `${hour} @ ${a}: ${alpha} over ${a}`);
        assert.ok(alpha >= a - (a * a) / 4 - 1e-9, `${hour} @ ${a}: ${alpha} dims too far`);
      }
      assert.ok(Math.abs(composite(3.999, a) - composite(4, a)) < 0.01, `jump at the hour @ ${a}`);
    }
  });

  test("near the end fades towards hour 48", () => {
    const { base, over, overOpacity } = crossFade(47.9);
    assert.equal(base, 47);
    assert.equal(over, 48);
    assert.ok(Math.abs(overOpacity - 0.9) < 1e-9, `opacity ${overOpacity}`);
  });

  test("at hour 48 shows hour 48 alone, and clamps past it", () => {
    const alone = { baseOpacity: 1, overOpacity: 0 };
    assert.deepEqual(crossFade(48), { base: 48, over: 48, ...alone });
    assert.deepEqual(crossFade(60), { base: 48, over: 48, ...alone });
    assert.deepEqual(crossFade(-2), { base: 0, over: 1, ...alone });
  });
});
