import type { HeatmapResponse, PlanResponse } from "@/shared/api/types";

/**
 * A Recorded Trip is a Trip plan, and its Heatmap when it had one, kept from an earlier
 * planning: a Demo preset's recording (features/demo-replay) or a Recent trip saved in this
 * browser (`trip-recordings`). Replaying one sends no plan, Heatmap or weather request.
 */

/** The shortest planning wait a replay shows, so it still walks through Waiting → result. */
export const REPLAY_MIN_WAIT_MS = 1_200;

/** Heatmaps of replayed Trip plans, by `plan_id`, for the Heatmap query to read. */
const replayedHeatmaps = new Map<string, HeatmapResponse>();

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/**
 * Replays a Recorded Trip once `load` resolves and at least the minimum planning wait has
 * passed. Its Heatmap, if any, is kept for the Heatmap query; null from `load` stays null.
 */
export async function replayRecordedTrip(
  load: () => Promise<{ plan: PlanResponse; heatmap: HeatmapResponse | null } | null>,
  signal: AbortSignal,
): Promise<PlanResponse | null> {
  const recorded = await load();
  if (!recorded) return null;
  await wait(REPLAY_MIN_WAIT_MS, signal);
  if (recorded.heatmap) replayedHeatmaps.set(recorded.plan.plan_id, recorded.heatmap);
  return recorded.plan;
}

/** The recorded Heatmap of a replayed Trip plan, or undefined for a live one. */
export function replayedHeatmap(planId: string): HeatmapResponse | undefined {
  return replayedHeatmaps.get(planId);
}
