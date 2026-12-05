import type { HeatmapResponse, PlanRequest, PlanResponse } from "@/shared/api/types";
import { DEMO_REPLAYS } from "@/features/demo-replay/replays";
import type { DemoPresetId } from "@/features/trip-form/demo-presets";

/**
 * Demo Trips are replays: `pnpm record:demos` planned each Demo preset once on the real
 * API, and Run demo plays that Trip plan and Heatmap back from static files. A demo never
 * calls the plan or weather API, so it spends no forecast quota. It keeps the recorded
 * departure and forecast together, so the weather matches the times on screen.
 */

/** One recorded Demo Trip: the request it planned and when. */
export type DemoReplayEntry = { recordedAt: string; request: PlanRequest };

/** A replay file in public/demo-replays/, written by the recorder from the API's own responses. */
type DemoReplayFile = { plan: PlanResponse; heatmap: HeatmapResponse };

/** The shortest planning wait a replay shows, so a demo still walks through Waiting → result. */
export const REPLAY_MIN_WAIT_MS = 1_200;

/** Heatmaps of replayed Trip plans, by `plan_id`, for the Heatmap query to read. */
const replayedHeatmaps = new Map<string, HeatmapResponse>();

export function demoReplay(id: DemoPresetId): DemoReplayEntry {
  return DEMO_REPLAYS[id];
}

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

async function fetchReplay(id: DemoPresetId, signal: AbortSignal): Promise<DemoReplayFile> {
  const response = await fetch(`${import.meta.env.BASE_URL}demo-replays/${id}.json`, { signal });
  if (!response.ok) throw new Error(`Demo replay ${id}: HTTP ${response.status}`);
  // Trusted like an API response: the recorder wrote the API's own typed bodies.
  const file: DemoReplayFile = await response.json();
  return file;
}

/** The recorded Trip plan of a Demo preset, after at least the minimum planning wait. */
export async function replayDemoPlan(id: DemoPresetId, signal: AbortSignal): Promise<PlanResponse> {
  const [file] = await Promise.all([fetchReplay(id, signal), wait(REPLAY_MIN_WAIT_MS, signal)]);
  replayedHeatmaps.set(file.plan.plan_id, file.heatmap);
  return file.plan;
}

/** The recorded Heatmap of a replayed Trip plan, or undefined for a live one. */
export function replayedHeatmap(planId: string): HeatmapResponse | undefined {
  return replayedHeatmaps.get(planId);
}
