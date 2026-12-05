import type { Rgb, ZoneColours } from "@/features/heatmap/risk-zones";
import { RISK_STYLES } from "@/features/risk/risk-style";

const rgbOf = (level: keyof typeof RISK_STYLES): Rgb => {
  const [r, g, b] = RISK_STYLES[level].color;
  return [r, g, b];
};

/**
 * The weather pockets' zone colours, built from the Risk colours exactly as the Heatmap
 * builds its own (`heatmap-image.ts`, which keeps them private), so idle weather and
 * playback weather look the same.
 */
export const POCKET_COLOURS: ZoneColours = [
  rgbOf("low"),
  rgbOf("moderate"),
  rgbOf("high"),
  rgbOf("severe"),
  rgbOf("no_travel"),
];
