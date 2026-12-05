import type { ForecastMeta } from "@/shared/api/types";
import { formatPlannedAt } from "@/shared/lib/local-time";

/**
 * The forecast source pill's text and its staleness decision (spec: Heatmap and forecast
 * source). Pure: the pill passes the time in. The client never computes a stale threshold;
 * it only compares the time with the backend's `stale_at`.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** "NWS + Open-Meteo", in the backend's order; null when no provider supplied a forecast. */
export function providerLine(providers: readonly string[]): string | null {
  return providers.length === 0 ? null : providers.join(" + ");
}

/**
 * How long ago the forecast was updated: "updated just now", "updated 12 min ago",
 * "updated 3 hr ago". Whole minutes and hours, rounded down. A time ahead of `now` (a clock
 * that runs behind the server's) reads "just now". Null without an update time.
 */
export function updateAge({ now, updatedAt }: { now: Date; updatedAt: string | null }) {
  if (updatedAt === null) return null;
  const at = Date.parse(updatedAt);
  if (Number.isNaN(at)) return null;
  const age = now.getTime() - at;
  if (age < MINUTE_MS) return "updated just now";
  if (age < HOUR_MS) return `updated ${Math.floor(age / MINUTE_MS)} min ago`;
  return `updated ${Math.floor(age / HOUR_MS)} hr ago`;
}

/**
 * Coverage (the share of Checkpoints with a known Risk level) as "96% coverage". It rounds
 * to the nearest percent, but never to 100% while a Checkpoint is Unknown, nor to 0% while
 * one is known.
 */
export function coverageLine(coverage: number): string {
  const share = Math.min(Math.max(coverage, 0), 1);
  let percent = Math.round(share * 100);
  if (share < 1) percent = Math.min(percent, 99);
  if (share > 0) percent = Math.max(percent, 1);
  return `${percent}% coverage`;
}

/** The forecast is stale once `now` reaches the backend's `stale_at`; never without one. */
export function isStale(now: Date, staleAt: string | null): boolean {
  if (staleAt === null) return false;
  const at = Date.parse(staleAt);
  return !Number.isNaN(at) && now.getTime() >= at;
}

/** What the pill shows for one Trip plan's forecast at one moment. */
export type ForecastSummary =
  | {
      kind: "known";
      /** The collapsed pill's line: "Forecast: NWS + Open-Meteo", with "· out of date" once stale. */
      line: string;
      /** The expanded parts: providers, update age, coverage, planned time. */
      parts: string[];
      /** Every part on one line, for a tooltip or a screen reader. */
      full: string;
      stale: boolean;
    }
  | {
      /**
       * The departure had passed when the Trip plan was made: its weather is model analysis
       * (near-actual), not a forecast, so there is nothing to update.
       */
      kind: "replay";
      line: string;
      parts: string[];
      full: string;
      stale: false;
    }
  | {
      /** No provider supplied a forecast (every Checkpoint Unknown): nothing to update. */
      kind: "unavailable";
      line: string;
      parts: string[];
      full: string;
      stale: false;
    };

const UNAVAILABLE_LINE = "Weather unavailable";
const REPLAY_LINE = "Replay · past weather";

/**
 * The pill's text for `forecast` at `now`, e.g. parts "Forecast: NWS + Open-Meteo",
 * "updated 12 min ago", "96% coverage", "planned 9:12 AM CDT". `timeZone` reads the
 * planned time in a given zone (tests); the viewer's own zone by default.
 */
export function forecastSummary({
  forecast,
  now,
  timeZone,
}: {
  forecast: ForecastMeta;
  now: Date;
  timeZone?: string;
}): ForecastSummary {
  const planned = formatPlannedAt(forecast.planned_at, { weekday: false, timeZone });
  const plannedPart = planned === null ? [] : [`planned ${planned}`];
  const providers = providerLine(forecast.providers);
  if (providers === null) {
    const parts = [UNAVAILABLE_LINE, ...plannedPart];
    return {
      kind: "unavailable",
      line: UNAVAILABLE_LINE,
      parts,
      full: parts.join(" · "),
      stale: false,
    };
  }
  if (forecast.replay) {
    const parts = [REPLAY_LINE, providers, coverageLine(forecast.coverage), ...plannedPart];
    return { kind: "replay", line: REPLAY_LINE, parts, full: parts.join(" · "), stale: false };
  }
  const source = `Forecast: ${providers}`;
  const stale = isStale(now, forecast.stale_at);
  const age = updateAge({ now, updatedAt: forecast.updated_at });
  const parts = [
    source,
    ...(age === null ? [] : [age]),
    coverageLine(forecast.coverage),
    ...plannedPart,
  ];
  return {
    kind: "known",
    line: stale ? `${source} · out of date` : source,
    parts,
    full: parts.join(" · "),
    stale,
  };
}
