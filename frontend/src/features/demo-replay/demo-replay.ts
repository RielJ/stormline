import type { HeatmapResponse, PlanRequest, PlanResponse } from "@/shared/api/types";
import { DEMO_REPLAYS } from "@/features/demo-replay/replays";
import type { DemoPresetId } from "@/features/trip-form/demo-presets";
import { replayRecordedTrip } from "@/features/recorded-trip/replay";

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

export function demoReplay(id: DemoPresetId): DemoReplayEntry {
  return DEMO_REPLAYS[id];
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
  const plan = await replayRecordedTrip(() => fetchReplay(id, signal), signal);
  if (!plan) throw new Error(`Demo replay ${id} is missing`);
  return plan;
}
