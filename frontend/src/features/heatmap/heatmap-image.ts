import type { HeatmapResponse } from "@/shared/api/types";
import { RISK_STYLES } from "@/features/risk/risk-style";
import {
  buildRiskZones,
  type Rgb,
  type RiskZones,
  type ZoneColours,
} from "@/features/heatmap/risk-zones";

const rgbOf = (level: keyof typeof RISK_STYLES): Rgb => {
  const [r, g, b] = RISK_STYLES[level].color;
  return [r, g, b];
};

/** The zone colours are the Checkpoints' colours, so the map and the cards agree (story 61). */
const ZONE_COLOURS: ZoneColours = [
  rgbOf("low"),
  rgbOf("moderate"),
  rgbOf("high"),
  rgbOf("severe"),
  rgbOf("no_travel"),
];

/**
 * The smooth risk zones of a Heatmap, coloured like the Checkpoints. `paint(hour)` makes one
 * hour's image; null when the Heatmap has no cells.
 */
export function riskZonesOf(heatmap: HeatmapResponse): RiskZones | null {
  return buildRiskZones(heatmap, ZONE_COLOURS);
}
