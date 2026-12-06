// Smooth risk zones: the Heatmap's cells blurred into one image per Slider hour, ported from
// the v6 "Day shift" prototype (`buildZones` and `zonesLayer.paint`). Pure, no DOM: `node
// --test` imports this file directly, so it may import values only from relative siblings
// with the `.ts` extension (see features/playback/playback-hour.test.ts).
import type { HeatmapResponse } from "@/shared/api/types";

export type Rgb = readonly [number, number, number];
/** The colours of the five Risk levels, Low (0) to No Travel (4). */
export type ZoneColours = readonly [Rgb, Rgb, Rgb, Rgb, Rgb];
export type ZoneHeatmap = Pick<HeatmapResponse, "cell_deg" | "cells" | "risk">;
/** [west, south, east, north], as deck.gl BitmapLayer bounds. */
export type ZoneBounds = [number, number, number, number];

export type RiskZones = {
  /** Where the image goes. Its rows are spaced in Web Mercator, like the map. */
  bounds: ZoneBounds;
  width: number;
  height: number;
  /** The RGBA image (width × height × 4 bytes, row 0 at the north edge) for one hour. */
  paint(hour: number): Uint8ClampedArray<ArrayBuffer>;
};

/** The last Slider hour (the same as playback-hour's MAX_SLIDER_HOUR). */
const LAST_HOUR = 48;
/**
 * Fine grid step and blur sigma (both in degrees) as in v6. ZW is v6's image width; here
 * it caps the longer side, so a north-south Corridor's 49 images stay small too.
 */
const FINE = 0.05;
const SIG = 0.17;
const ZW = 720;
/** Zone alpha per level. Low keeps a faint tint so a calm Corridor still reads as covered. */
const ZA = [0.13, 0.3, 0.42, 0.5, 0.6] as const;
const KR = Math.ceil((2.5 * SIG) / FINE);
const KER = Float64Array.from({ length: 2 * KR + 1 }, (_, k) =>
  Math.exp(-(((k - KR) * FINE) ** 2) / (2 * SIG * SIG)),
);
/**
 * Not in v6, which painted Unknown as Low. An Unknown cell's blurred share of a pixel
 * clears its tint: fully from 0.25 (about a lone cell's share at its own centre), not at
 * all below 0.1 (its share at a neighbour's centre). The map shows through Unknown weather.
 */
const HOLE_FROM = 0.1;
const HOLE_TO = 0.25;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ss = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const iY = (y: number) => ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI;

/**
 * Precompute the zones of one Heatmap: the fine grid, its coverage mask and a pixel table
 * (fine-grid offset, bilinear weights and coverage per covered pixel), so painting an hour
 * is one blur and one tight loop. Null when the Heatmap has no cells.
 *
 * Cells come as centres; v6 keyed them by their south-west corner, centre − cell_deg / 2.
 * A risk value below 0 is Unknown: it is left out of that hour's field and coverage.
 */
export function buildRiskZones(heatmap: ZoneHeatmap, colours: ZoneColours): RiskZones | null {
  const cell = heatmap.cell_deg;
  const corners = heatmap.cells.map(({ lat, lon }) => [lon - cell / 2, lat - cell / 2] as const);
  if (corners.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of corners) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const NX = Math.round((maxX - minX) / cell) + 1;
  const NY = Math.round((maxY - minY) / cell) + 1;
  const grid = new Int32Array(NX * NY).fill(-1);
  corners.forEach(([x, y], i) => {
    grid[Math.round((y - minY) / cell) * NX + Math.round((x - minX) / cell)] = i;
  });
  const bb = { w: minX - cell, e: maxX + 2 * cell, s: minY - cell, n: maxY + 2 * cell };
  const FX = Math.ceil((bb.e - bb.w) / FINE) + 1;
  const FY = Math.ceil((bb.n - bb.s) / FINE) + 1;

  /** Separable Gaussian blur on the fine grid. */
  function blur(src: Float32Array): Float32Array {
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    for (let y = 0; y < FY; y++)
      for (let x = 0; x < FX; x++) {
        let s = 0;
        for (let k = -KR; k <= KR; k++) {
          const xx = x + k;
          if (xx >= 0 && xx < FX) s += KER[k + KR]! * src[y * FX + xx]!;
        }
        tmp[y * FX + x] = s;
      }
    for (let y = 0; y < FY; y++)
      for (let x = 0; x < FX; x++) {
        let s = 0;
        for (let k = -KR; k <= KR; k++) {
          const yy = y + k;
          if (yy >= 0 && yy < FY) s += KER[k + KR]! * tmp[yy * FX + x]!;
        }
        out[y * FX + x] = s;
      }
    return out;
  }

  // The cell under each fine-grid point, or -1 outside the Corridor.
  const fineId = new Int32Array(FX * FY).fill(-1);
  for (let y = 0; y < FY; y++)
    for (let x = 0; x < FX; x++) {
      const gx = Math.floor((bb.w + x * FINE - minX) / cell);
      const gy = Math.floor((bb.s + y * FINE - minY) / cell);
      if (gx >= 0 && gy >= 0 && gx < NX && gy < NY) fineId[y * FX + x] = grid[gy * NX + gx]!;
    }
  const maskB = blur(Float32Array.from(fineId, (id) => (id >= 0 ? 1 : 0)));
  const kSum = maskB.reduce((a, b) => Math.max(a, b), 0);

  // Pixel table, rows spaced in Web Mercator so the image lines up with the map.
  const y0 = mY(bb.n);
  const y1 = mY(bb.s);
  // Height over width of the bbox in Web Mercator.
  const aspect = (y0 - y1) / (((bb.e - bb.w) * Math.PI) / 180);
  const W = aspect > 1 ? Math.max(1, Math.round(ZW / aspect)) : ZW;
  const H = aspect > 1 ? ZW : Math.max(1, Math.round(ZW * aspect));
  const po: number[] = [];
  const ptx: number[] = [];
  const pty: number[] = [];
  const pcov: number[] = [];
  const pix: number[] = [];
  const sample = (f: Float32Array, o: number, tx: number, ty: number) =>
    lerp(lerp(f[o]!, f[o + 1]!, tx), lerp(f[o + FX]!, f[o + FX + 1]!, tx), ty);
  for (let j = 0; j < H; j++) {
    const fy = (iY(lerp(y0, y1, (j + 0.5) / H)) - bb.s) / FINE;
    if (fy < 0 || fy > FY - 1) continue;
    for (let i = 0; i < W; i++) {
      const fx = ((bb.e - bb.w) * (i + 0.5)) / W / FINE;
      if (fx < 0 || fx > FX - 1) continue;
      const ix = clamp(Math.floor(fx), 0, FX - 2);
      const iy = clamp(Math.floor(fy), 0, FY - 2);
      const tx = clamp(fx - ix, 0, 1);
      const ty = clamp(fy - iy, 0, 1);
      const o = iy * FX + ix;
      const cov = ss(0.2, 0.55, sample(maskB, o, tx, ty) / kSum);
      if (cov <= 0) continue;
      po.push(o);
      ptx.push(tx);
      pty.push(ty);
      pcov.push(cov);
      pix.push(j * W + i);
    }
  }
  const n = po.length;

  function paint(hour: number): Uint8ClampedArray<ArrayBuffer> {
    const row = heatmap.risk[hour] ?? [];
    const value = new Float32Array(FX * FY);
    const known = new Float32Array(FX * FY);
    const unknown = new Float32Array(FX * FY);
    let anyUnknown = false;
    for (let i = 0; i < fineId.length; i++) {
      const id = fineId[i]!;
      if (id < 0) continue;
      const risk = row[id] ?? -1;
      if (risk >= 0) {
        value[i] = risk;
        known[i] = 1;
      } else {
        unknown[i] = 1;
        anyUnknown = true;
      }
    }
    const knownB = anyUnknown ? blur(known) : maskB;
    const unknownB = anyUnknown ? blur(unknown) : null;
    const field = blur(value);
    for (let i = 0; i < field.length; i++)
      field[i] = knownB[i]! > 1e-6 ? field[i]! / knownB[i]! : 0;

    const d = new Uint8ClampedArray(W * H * 4);
    for (let k = 0; k < n; k++) {
      const o = po[k]!;
      const tx = ptx[k]!;
      const ty = pty[k]!;
      const cov = unknownB
        ? ss(0.2, 0.55, sample(knownB, o, tx, ty) / kSum) *
          (1 - ss(HOLE_FROM, HOLE_TO, sample(unknownB, o, tx, ty) / kSum))
        : pcov[k]!;
      if (cov <= 0) continue;
      const s = sample(field, o, tx, ty);
      const lo = clamp(Math.floor(s), 0, 3);
      const fr = s - lo;
      const hi = lo + 1;
      const t = ss(0.46, 0.54, fr);
      const cLo = colours[lo]!;
      const cHi = colours[hi]!;
      let r = lerp(cLo[0], cHi[0], t);
      let g = lerp(cLo[1], cHi[1], t);
      let bl = lerp(cLo[2], cHi[2], t);
      let al = lerp(ZA[lo]!, ZA[hi]!, t);
      // A thin darker contour on each level boundary.
      const edge = 1 - clamp(Math.abs(fr - 0.5) / 0.035, 0, 1);
      if (edge > 0) {
        const dk = 1 - 0.3 * edge;
        r = lerp(r, cHi[0] * dk, edge);
        g = lerp(g, cHi[1] * dk, edge);
        bl = lerp(bl, cHi[2] * dk, edge);
        al = Math.max(al, 0.7 * edge);
      }
      const q = pix[k]! * 4;
      d[q] = r;
      d[q + 1] = g;
      d[q + 2] = bl;
      d[q + 3] = 255 * al * cov;
    }
    return d;
  }

  return { bounds: [bb.w, bb.s, bb.e, bb.n], width: W, height: H, paint };
}

export type CrossFade = {
  /** The hour the Slider is in, drawn at `baseOpacity`. */
  base: number;
  baseOpacity: number;
  /** The next hour, drawn on top of `base` at `overOpacity`. */
  over: number;
  overOpacity: number;
};

/**
 * Which two hourly images to draw at a fractional Slider hour: the hour it falls in fades
 * out as the next one fades in, by the fraction gone. Where both hours have a zone it dims
 * a little half way (at most a quarter of its alpha squared), but it never jumps at the
 * hour. Drawing the next hour over the full current one made a zone up to twice as strong
 * just before the hour, then dropped it back: a flicker every playback hour.
 */
export function crossFade(hour: number, lastHour = LAST_HOUR): CrossFade {
  const h = Number.isFinite(hour) ? clamp(hour, 0, lastHour) : 0;
  const base = Math.floor(h);
  const overOpacity = h - base;
  return { base, baseOpacity: 1 - overOpacity, over: Math.min(lastHour, base + 1), overOpacity };
}
