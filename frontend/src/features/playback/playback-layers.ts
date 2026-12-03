import type { Layer } from "@deck.gl/core";

import type { PlanResponse } from "@/shared/api/types";

const NO_LAYERS: Layer[] = [];

/**
 * STUB, filled by ticket 12: the Truck marker and its trail on each Route at the
 * fractional Slider hour `hour` (playback store), drawn above every other layer.
 * Returns no layers until then.
 */
export function usePlaybackLayers(_plan: PlanResponse | undefined, _hour: number): Layer[] {
  return NO_LAYERS;
}
