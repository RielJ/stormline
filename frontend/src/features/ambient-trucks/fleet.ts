/**
 * Decorative trucks for the empty map: a few interstates as coarse [lon, lat] lines and a
 * fleet driving them on loops. Nothing here is routing data; it only has to look plausible
 * at the continental zoom the empty state shows.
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

export type Truck = {
  road: Interstate;
  /** True to drive the line from its last point to its first. */
  reverse: boolean;
  /** Seconds for one end-to-end run; the truck then starts over. */
  lapSeconds: number;
  /** Where along the run it starts, 0–1. */
  offset: number;
};

/** Two or so per road, in both directions, at staggered speeds and starting points. */
export const FLEET: readonly Truck[] = [
  { road: "I-80", reverse: false, lapSeconds: 150, offset: 0.1 },
  { road: "I-80", reverse: true, lapSeconds: 170, offset: 0.55 },
  { road: "I-90", reverse: false, lapSeconds: 160, offset: 0.7 },
  { road: "I-90", reverse: true, lapSeconds: 180, offset: 0.25 },
  { road: "I-40", reverse: false, lapSeconds: 140, offset: 0.4 },
  { road: "I-40", reverse: true, lapSeconds: 155, offset: 0.85 },
  { road: "I-10", reverse: true, lapSeconds: 150, offset: 0.15 },
  { road: "I-10", reverse: false, lapSeconds: 165, offset: 0.6 },
  { road: "I-70", reverse: false, lapSeconds: 130, offset: 0.3 },
  { road: "I-35", reverse: true, lapSeconds: 120, offset: 0.5 },
  { road: "I-35", reverse: false, lapSeconds: 135, offset: 0.05 },
  { road: "I-95", reverse: false, lapSeconds: 125, offset: 0.35 },
  { road: "I-5", reverse: true, lapSeconds: 110, offset: 0.65 },
];

/** Planar length of a step, with longitude shrunk by latitude so speeds look even. */
function stepLength(a: LonLat, b: LonLat): number {
  const k = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * k, b[1] - a[1]);
}

export type Placed = {
  lon: number;
  lat: number;
  /** Degrees clockwise from north. */ bearing: number;
};

/** The point `fraction` (wrapped into 0–1) of the way along `line`, and the heading there. */
export function pointAlong(line: readonly LonLat[], fraction: number): Placed {
  const first = line[0];
  if (!first) throw new Error("pointAlong needs a line with at least one point");
  const steps = line.slice(1).map((b, i) => ({ a: line[i] ?? first, b }));
  const total = steps.reduce((sum, s) => sum + stepLength(s.a, s.b), 0);
  if (steps.length === 0 || total === 0) return { lon: first[0], lat: first[1], bearing: 0 };

  let left = (((fraction % 1) + 1) % 1) * total;
  for (const [i, { a, b }] of steps.entries()) {
    const length = stepLength(a, b);
    if (left > length && i < steps.length - 1) {
      left -= length;
      continue;
    }
    const t = length === 0 ? 0 : Math.min(left / length, 1);
    const k = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
    const bearing = (Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI;
    return {
      lon: a[0] + (b[0] - a[0]) * t,
      lat: a[1] + (b[1] - a[1]) * t,
      bearing: (bearing + 360) % 360,
    };
  }
  throw new Error("unreachable: the last step always places the point");
}

/** Where `truck` is `seconds` after the animation started. */
export function placeTruck(truck: Truck, seconds: number): Placed {
  const line = INTERSTATES[truck.road];
  const run = truck.offset + seconds / truck.lapSeconds;
  return pointAlong(truck.reverse ? line.toReversed() : line, run);
}
