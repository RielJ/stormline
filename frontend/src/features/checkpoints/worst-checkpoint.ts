import type { Checkpoint, RiskLevel } from "@/shared/api/types";

/** Higher is worse. Unknown ranks below Low, so a forecast gap never hides a graded point. */
const SEVERITY = {
  unknown: -1,
  low: 0,
  moderate: 1,
  high: 2,
  severe: 3,
  no_travel: 4,
} as const satisfies Record<RiskLevel, number>;

/** The index of the first Checkpoint with the worst Risk level (v6 `worstCheckpoint`); -1 if none. */
export function worstCheckpointIndex(
  checkpoints: readonly Pick<Checkpoint, "risk_level">[],
): number {
  let worst = -1;
  checkpoints.forEach((cp, i) => {
    const current = checkpoints[worst];
    if (!current || SEVERITY[cp.risk_level] > SEVERITY[current.risk_level]) worst = i;
  });
  return worst;
}

/** How many Checkpoints the drawer lists on each side of the shown one. */
export const NEARBY = 3;

/** The drawer's nearby rows: `NEARBY` before and after `index`, clipped to `count`. */
export function nearbyRange(index: number, count: number): { lo: number; hi: number } {
  return { lo: Math.max(0, index - NEARBY), hi: Math.min(count - 1, index + NEARBY) };
}
