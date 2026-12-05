import type { PlanRequest } from "@/shared/api/types";
import { wallClockInstant } from "@/shared/lib/local-time";
import { intervalLabel, weight, type UnitSystem } from "@/shared/units/format";
import { formatWallClock, zoneAbbreviation } from "@/features/trip-form/departure-window";

/** One read-only line of the Trip card: what it is and its value, already formatted. */
export type TripCardRow = { label: string; value: string };

/**
 * The Trip card's groups (spec: Left Trip card), in order: the places, the Trip's timing
 * and load, then Hours of Service.
 */
export type TripCardGroup = {
  id: "places" | "trip" | "hos";
  /** The group's name for assistive tech. */
  label: string;
  rows: readonly TripCardRow[];
};

/** "Woodridge, IL, USA" → "Woodridge". */
export function shortPlace(label: string): string {
  return label.split(",")[0]?.trim() || label;
}

/** The Trip in a few words, for the card's title and its collapsed pill: "Woodridge → Denver". */
export function tripRoute(request: Pick<PlanRequest, "origin" | "destination">): string {
  return `${shortPlace(request.origin.label)} → ${shortPlace(request.destination.label)}`;
}

const hours = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** "2 h", "0.5 h". */
function formatHours(h: number): string {
  return `${hours.format(h)} h`;
}

/**
 * The Departure time in the origin's local wall clock, with the zone's abbreviation once
 * it is known: "Thu, Dec 3, 8:00 AM CST".
 */
export function formatDeparture(local: string, timeZone: string | undefined): string {
  const clock = formatWallClock(local);
  if (!timeZone) return clock;
  return `${clock} ${zoneAbbreviation({ now: wallClockInstant(local, timeZone), timeZone })}`;
}

type TripCardRowsInput = {
  /** The submitted Trip: the one whose Trip plan is on screen, never an editor draft. */
  request: PlanRequest;
  /** The origin's IANA zone (the Trip plan's `timezone`), if known. */
  timeZone: string | undefined;
  system: UnitSystem;
};

/**
 * The read-only rows of the Trip card in the current Unit system. Pure, so changing units
 * only formats again; nothing is requested.
 */
export function tripCardRows({ request, timeZone, system }: TripCardRowsInput): TripCardGroup[] {
  const hos: TripCardRow[] = [{ label: "Hours of Service", value: request.hos ? "On" : "Off" }];
  // The driver's hours matter only while Hours of Service apply.
  if (request.hos) {
    hos.push(
      { label: "Driven this shift", value: formatHours(request.hos_driven_h) },
      { label: "Since last Break", value: formatHours(request.hos_since_break_h) },
    );
  }
  return [
    {
      id: "places",
      label: "Places",
      rows: [
        { label: "Origin", value: request.origin.label },
        { label: "Destination", value: request.destination.label },
      ],
    },
    {
      id: "trip",
      label: "Departure and load",
      rows: [
        { label: "Departure", value: formatDeparture(request.departure_local, timeZone) },
        { label: "Load weight", value: weight(request.load_lb, system) },
        {
          label: "Sampling interval",
          value: `Every ${intervalLabel(request.interval_mi, system)}`,
        },
      ],
    },
    { id: "hos", label: "Hours of Service", rows: hos },
  ];
}
