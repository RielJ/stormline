// Pure: made-up long-haul roads for where the map has none to drive on (below about zoom 4.5
// no motorway is in the tiles anywhere, and the hard-coded Interstates only cover the US).
// Smooth seeded curves across the viewport, in screen pixels, cut wherever they cross water.
import { createRandom } from "./fleet.ts";
import type { Px, Viewport } from "./spawn-filter.ts";

/**
 * `count` gentle curves through the viewport: each starts at a seeded point, heads a seeded
 * way and bends slowly, walked both ways until it leaves the viewport. Points are `stepPx`
 * apart.
 */
export function syntheticRoads({
  seed,
  viewport: { width, height },
  count = 8,
  stepPx = 20,
}: {
  seed: number;
  viewport: Viewport;
  count?: number;
  stepPx?: number;
}): Px[][] {
  const random = createRandom(seed ^ 0x40ad);
  const inside = (p: Px) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height;
  const maxSteps = Math.ceil((2 * (width + height)) / stepPx);
  return Array.from({ length: count }, () => {
    const start = { x: random() * width, y: random() * height };
    const heading = random() * 2 * Math.PI;
    // A slow, bounded bend: highways curve, they don't wiggle.
    const walk = (direction: number): Px[] => {
      const out: Px[] = [];
      let p = start;
      let angle = heading + (direction < 0 ? Math.PI : 0);
      let turn = 0;
      for (let i = 0; i < maxSteps; i++) {
        turn = Math.max(-0.035, Math.min(0.035, turn + (random() - 0.5) * 0.02));
        angle += turn;
        p = { x: p.x + Math.cos(angle) * stepPx, y: p.y + Math.sin(angle) * stepPx };
        if (!inside(p)) break;
        out.push(p);
      }
      return out;
    };
    const back = walk(-1).reverse();
    return [...back, start, ...walk(1)];
  });
}

/** The parts of `line` on land: split wherever a point is over water. */
export function landRuns(line: readonly Px[], isWater: (p: Px) => boolean): Px[][] {
  const runs: Px[][] = [];
  let run: Px[] = [];
  for (const p of line) {
    if (isWater(p)) {
      if (run.length > 1) runs.push(run);
      run = [];
    } else {
      run.push(p);
    }
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

/** The total length of `lines`, in pixels. */
export function totalLength(lines: readonly (readonly Px[])[]): number {
  let total = 0;
  for (const line of lines)
    for (let i = 1; i < line.length; i++)
      total += Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.y - line[i - 1]!.y);
  return total;
}
