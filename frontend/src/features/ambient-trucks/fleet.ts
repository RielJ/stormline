/**
 * The decorative fleet's raw material: a few interstates as coarse [lon, lat] lines for the
 * low-zoom map, a seeded random source and the trucks' restrained palette. Nothing here is
 * routing data; it only has to look plausible at the continental zoom the landing shows.
 */

export type LonLat = readonly [number, number];

export const INTERSTATES = {
  "I-5": [
    [-117.16, 32.72],
    [-118.24, 34.05],
    [-121.49, 38.58],
    [-122.39, 40.59],
    [-122.87, 42.33],
    [-123.09, 44.05],
    [-122.68, 45.52],
    [-122.33, 47.61],
  ],
  "I-10": [
    [-118.24, 34.05],
    [-112.07, 33.45],
    [-110.97, 32.22],
    [-106.49, 31.76],
    [-98.49, 29.42],
    [-95.37, 29.76],
    [-91.15, 30.45],
    [-88.04, 30.69],
    [-84.28, 30.44],
    [-81.66, 30.33],
  ],
  "I-35": [
    [-99.51, 27.53],
    [-98.49, 29.42],
    [-97.74, 30.27],
    [-96.8, 32.78],
    [-97.52, 35.47],
    [-97.34, 37.69],
    [-94.58, 39.1],
    [-93.61, 41.59],
    [-93.27, 44.98],
    [-92.1, 46.79],
  ],
  "I-40": [
    [-117.02, 34.9],
    [-111.65, 35.2],
    [-106.65, 35.08],
    [-101.83, 35.22],
    [-97.52, 35.47],
    [-92.29, 34.75],
    [-90.05, 35.15],
    [-86.78, 36.16],
    [-83.92, 35.96],
    [-79.79, 36.07],
    [-78.64, 35.78],
  ],
  "I-70": [
    [-112.58, 38.6],
    [-108.55, 39.06],
    [-104.99, 39.74],
    [-97.61, 38.84],
    [-94.58, 39.1],
    [-90.2, 38.63],
    [-86.16, 39.77],
    [-82.99, 39.96],
    [-80.72, 40.06],
    [-76.61, 39.29],
  ],
  "I-80": [
    [-122.42, 37.77],
    [-121.49, 38.58],
    [-119.81, 39.53],
    [-111.89, 40.76],
    [-104.82, 41.14],
    [-100.77, 41.12],
    [-95.94, 41.26],
    [-93.61, 41.59],
    [-88.08, 41.53],
    [-83.55, 41.65],
    [-81.7, 41.4],
    [-77.0, 41.0],
    [-74.1, 40.9],
  ],
  "I-90": [
    [-122.33, 47.61],
    [-117.43, 47.66],
    [-114.0, 46.87],
    [-108.5, 45.78],
    [-103.23, 44.08],
    [-96.73, 43.55],
    [-89.4, 43.07],
    [-87.63, 41.88],
    [-81.69, 41.5],
    [-78.88, 42.89],
    [-73.76, 42.65],
    [-71.06, 42.36],
  ],
  "I-95": [
    [-80.19, 25.76],
    [-81.66, 30.33],
    [-81.1, 32.08],
    [-78.88, 35.05],
    [-77.44, 37.54],
    [-77.04, 38.9],
    [-76.61, 39.29],
    [-75.17, 39.95],
    [-74.0, 40.71],
    [-71.06, 42.36],
  ],
} as const satisfies Record<string, readonly LonLat[]>;

export type Interstate = keyof typeof INTERSTATES;

/** A random source in [0, 1). Seeded, so a seed always gives the same fleet and pockets. */
export type Random = () => number;

/** Mulberry32: tiny, fast and good enough for decoration. */
export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number in [min, max) from `random`. */
export function between(random: Random, [min, max]: readonly [number, number]): number {
  return min + (max - min) * random();
}

/** A fresh seed for one page load; tests inject their own. */
export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 32);
}

/**
 * The trucks' restrained palette: muted slate, steel, teal and taupe. Each tone colours one
 * truck's cab and its route fragment.
 */
export const TONES = ["#475569", "#3f6b8a", "#2f7a6d", "#7c6f64"] as const;

export type Tone = (typeof TONES)[number];
