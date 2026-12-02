import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  OctagonAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import type { Checkpoint, RiskLevel } from "@/shared/api/types";

export type RiskStyle = {
  /** RGBA for deck.gl layers. */
  color: [number, number, number, number];
  icon: LucideIcon;
  label: string;
};

/**
 * Colour, icon and text per Risk level: Low green, Moderate yellow, High orange, Severe
 * red, No Travel purple, Unknown grey. The icon and text keep the level readable without
 * colour.
 */
export const RISK_STYLES: Record<RiskLevel, RiskStyle> = {
  low: { color: [22, 163, 74, 255], icon: CircleCheck, label: "Low" },
  moderate: { color: [234, 179, 8, 255], icon: CircleAlert, label: "Moderate" },
  high: { color: [249, 115, 22, 255], icon: TriangleAlert, label: "High" },
  severe: { color: [220, 38, 38, 255], icon: OctagonAlert, label: "Severe" },
  no_travel: { color: [147, 51, 234, 255], icon: Ban, label: "No Travel" },
  unknown: { color: [148, 163, 184, 255], icon: CircleHelp, label: "Unknown" },
};

/** Colour, icon and text for a Checkpoint's Risk level. */
export function riskStyle(checkpoint: Pick<Checkpoint, "risk_level">): RiskStyle {
  return RISK_STYLES[checkpoint.risk_level];
}

/** CSS colour for a Risk level, for swatches next to its text. */
export function riskCssColor(level: RiskLevel): string {
  const [r, g, b] = RISK_STYLES[level].color;
  return `rgb(${r} ${g} ${b})`;
}
