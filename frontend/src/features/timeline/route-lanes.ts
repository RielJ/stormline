import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { departureMs } from "@/features/playback/playback-format";
import { restSpans, tripHours, type RestSpan } from "@/features/playback/truck-at";
import {
  hourTicks,
  lanePieces,
  midnights,
  nightSpans,
  type HourSpan,
  type HourTick,
  type LanePiece,
} from "@/features/timeline/lane-pieces";

const HOUR_MS = 3_600_000;

/** One Route's lane: its level pieces, Rest stops and arrival, in Slider hours. */
export type Lane = {
  route: PlanRoute;
  totalH: number;
  pieces: LanePiece[];
  rests: RestSpan[];
};

export function laneOf(route: PlanRoute): Lane {
  const depart = departureMs(route);
  const rests = restSpans(route);
  const totalH = tripHours(route);
  const checkpoints = route.checkpoints.map((cp) => ({
    etaH: (Date.parse(cp.eta_utc) - depart) / HOUR_MS,
    level: cp.risk_level,
  }));
  return { route, totalH, pieces: lanePieces(checkpoints, rests, totalH), rests };
}

/** The axis under the lanes: night shading, hour ticks and each local midnight's weekday. */
export type TimelineAxis = {
  nights: HourSpan[];
  ticks: HourTick[];
  midnights: { h: number; day: string }[];
};

const localParts = new Map<string, Intl.DateTimeFormat>();

function partsFormat(timeZone: string): Intl.DateTimeFormat {
  let found = localParts.get(timeZone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    });
    localParts.set(timeZone, found);
  }
  return found;
}

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((p) => p.type === type)?.value ?? "";
}

/** The local clock hour (fractional) at `ms` in `timeZone`. */
function localHour(ms: number, timeZone: string): number {
  const parts = partsFormat(timeZone).formatToParts(new Date(ms));
  return Number(part(parts, "hour")) + Number(part(parts, "minute")) / 60;
}

export function timelineAxis(plan: PlanResponse): TimelineAxis {
  const first = plan.routes[0];
  const depart = first ? departureMs(first) : 0;
  const l0 = localHour(depart, plan.timezone);
  const mids = midnights(l0);
  return {
    nights: nightSpans(l0),
    ticks: hourTicks(mids),
    midnights: mids.map((h) => ({
      h,
      // A minute past midnight, so the weekday is the new day's.
      day: part(
        partsFormat(plan.timezone).formatToParts(new Date(depart + (h + 0.02) * HOUR_MS)),
        "weekday",
      ),
    })),
  };
}
