// A hand-built Route for the playback unit tests (`node --test`): import values only from
// relative siblings with the `.ts` extension.
import type { Checkpoint, PlanRoute, RiskLevel } from "@/shared/api/types";

const DEPART = Date.parse("2026-12-03T14:00:00Z");

/** An ISO instant `hours` after the test departure. */
export function at(hours: number): string {
  return new Date(DEPART + hours * 3_600_000).toISOString();
}

type CheckpointInput = {
  mile: number;
  /** Hours after departure. */
  etaH: number;
  level: RiskLevel;
  wind?: number;
  snow?: number;
  rain?: number;
};

function checkpoint({ mile, etaH, level, wind = 10, snow = 0, rain = 0 }: CheckpointInput) {
  const unknown = level === "unknown";
  return {
    position: [mile / 100, 0],
    distance_mi: mile,
    eta_utc: at(etaH),
    owned_mi: 25,
    wind_mph: unknown ? null : wind,
    rain_in: unknown ? null : rain,
    snow_in: unknown ? null : snow,
    gust_mph: null,
    levels: null,
    risk_level: level,
    deciding_condition: null,
    load_rule: null,
  } satisfies Checkpoint;
}

/**
 * 100 Route miles along the equator from lon 0 to lon 1 (vertices bunched at the start, so
 * interpolation crosses uneven segments). It drives 40 mph for the first hour and 60 mph for
 * the second. A Break at mile 40 (hours 1–1.5) and an Off-duty period at mile 70 (hours
 * 2–12), so it arrives 12.5 hours after departure.
 */
export function testRoute(checkpoints: CheckpointInput[] = DEFAULT_CHECKPOINTS): PlanRoute {
  return {
    id: "r0",
    polyline: [
      [0, 0],
      [0.1, 0],
      [0.25, 0],
      [1, 0],
    ],
    distance_mi: 100,
    drive_time_s: 7200,
    total_time_s: 12.5 * 3600,
    eta_utc: at(12.5),
    summary: {
      level_miles: { low: 0, moderate: 0, high: 0, severe: 0, no_travel: 0, unknown: 0 },
      avg_risk: null,
      eligible: true,
    },
    rest_stops: [
      { position: [0.4, 0], start_utc: at(1), end_utc: at(1.5), kind: "break" },
      { position: [0.7, 0], start_utc: at(2), end_utc: at(12), kind: "off_duty" },
    ],
    checkpoints: checkpoints.map(checkpoint),
    profile: [
      { distance_mi: 0, drive_time_s: 0 },
      { distance_mi: 40, drive_time_s: 3600 },
      { distance_mi: 100, drive_time_s: 7200 },
    ],
  };
}

/** Checkpoints every 25 miles: Low, Low, High, Severe, Unknown. */
const DEFAULT_CHECKPOINTS: CheckpointInput[] = [
  { mile: 0, etaH: 0, level: "low" },
  { mile: 25, etaH: 0.625, level: "low" },
  { mile: 50, etaH: 1.5 + 1 / 6, level: "high", wind: 38, snow: 0.3 },
  { mile: 75, etaH: 12 + 1 / 12, level: "severe", wind: 50 },
  { mile: 100, etaH: 12.5, level: "unknown" },
];
