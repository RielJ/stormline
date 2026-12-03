import type { Checkpoint, PlanRoute } from "@/shared/api/types";

const HOUR_MS = 3_600_000;

const clocks = new Map<string, Intl.DateTimeFormat>();
const dayClocks = new Map<string, Intl.DateTimeFormat>();

function formatter(
  cache: Map<string, Intl.DateTimeFormat>,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  let found = cache.get(timeZone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", { timeZone, ...options });
    cache.set(timeZone, found);
  }
  return found;
}

/** The Departure time in ms since the epoch: the origin Checkpoint's ETA. */
export function departureMs(route: PlanRoute): number {
  const origin = route.checkpoints[0];
  return origin ? Date.parse(origin.eta_utc) : 0;
}

/** Wall-clock time in the origin's zone `hour` hours after `departMs`: "6 PM", "6:30 PM". */
export function shortClock(departMs: number, hour: number, timeZone: string): string {
  return formatter(clocks, timeZone, { hour: "numeric", minute: "2-digit" })
    .format(new Date(departMs + hour * HOUR_MS))
    .replace(":00", "");
}

/** Weekday and wall-clock time: "Thu 6 PM". */
export function dayClock(departMs: number, hour: number, timeZone: string): string {
  return formatter(dayClocks, timeZone, { weekday: "short", hour: "numeric", minute: "2-digit" })
    .format(new Date(departMs + hour * HOUR_MS))
    .replace(",", "")
    .replace(":00", "");
}

const wholeMiles = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** "1,234" */
export function formatMiles(mi: number): string {
  return wholeMiles.format(mi);
}

/** "35 min", "2 h 10 min", "10 h". */
export function formatHours(hours: number): string {
  const minutes = Math.max(0, Math.round(hours * 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The weather a Checkpoint reports, as the live tag and drive bubble show it. */
export type TruckWeather = {
  wind: string;
  /** Only above 0.05 in/h, as in the approved prototype. */
  snow: string | null;
  rain: string | null;
};

/** Wind, snow and rain at a Checkpoint; null for an Unknown Checkpoint (no forecast). */
export function truckWeather(cp: Checkpoint): TruckWeather | null {
  if (cp.risk_level === "unknown" || cp.wind_mph === null) return null;
  const snow = cp.snow_in ?? 0;
  const rain = cp.rain_in ?? 0;
  return {
    wind: `${cp.wind_mph.toFixed(0)} mph`,
    snow: snow > 0.05 ? snow.toFixed(1) : null,
    rain: rain > 0.05 ? rain.toFixed(2) : null,
  };
}

/** The Load rule that raised a Checkpoint's Wind level, in a few words. */
export const LOAD_RULE_SHORT = {
  wind_35_over_40000_lb: "Heavy load: wind raised to Severe",
  wind_45_over_30000_lb: "Heavy load: wind raised to No Travel",
} as const satisfies Record<NonNullable<Checkpoint["load_rule"]>, string>;
