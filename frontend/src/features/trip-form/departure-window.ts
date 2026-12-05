import { toLocalInput } from "@/shared/lib/local-time";

/**
 * Departure time: from 30 days back (a replay of past weather) through 7 days ahead (spec:
 * Inputs). The server checks it too.
 */
export const MAX_DAYS_AHEAD = 7;
export const MAX_DAYS_BACK = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type DepartureWindow = {
  /** Wall-clock "YYYY-MM-DDTHH:mm" in the origin's zone. */
  earliest: string;
  latest: string;
};

export type DepartureCheck =
  | { kind: "ok" }
  | { kind: "past"; message: string }
  | { kind: "too-late"; message: string };

/** The allowed Departure times, as wall-clock strings in `timeZone`. */
export function departureWindow({
  now,
  timeZone,
}: {
  now: Date;
  timeZone: string;
}): DepartureWindow {
  return {
    earliest: toLocalInput(new Date(now.getTime() - MAX_DAYS_BACK * DAY_MS), timeZone),
    latest: toLocalInput(new Date(now.getTime() + MAX_DAYS_AHEAD * DAY_MS), timeZone),
  };
}

/** "Thu, Dec 10, 6:00 AM" for a wall-clock "YYYY-MM-DDTHH:mm" string. */
export function formatWallClock(local: string): string {
  const [day = "", time = ""] = local.split("T");
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  // Format as UTC so the browser's own zone never shifts the wall-clock value.
  const asUtc = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, date ?? 1, hour ?? 0, minute ?? 0));
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(asUtc);
}

/** Wall-clock strings of one zone compare correctly as strings ("YYYY-MM-DDTHH:mm"). */
export function checkDeparture(value: string, range: DepartureWindow): DepartureCheck {
  if (value < range.earliest) {
    return {
      kind: "past",
      message: `Departure time is more than ${MAX_DAYS_BACK} days ago. Pick a time no earlier than ${formatWallClock(range.earliest)}.`,
    };
  }
  if (value > range.latest) {
    return {
      kind: "too-late",
      message: `Departure can be at most ${MAX_DAYS_AHEAD} days ahead, until ${formatWallClock(range.latest)}.`,
    };
  }
  return { kind: "ok" };
}

/** Short zone name at `now`, e.g. "CST". */
export function zoneAbbreviation({ now, timeZone }: { now: Date; timeZone: string }): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(
    now,
  );
  return parts.find((p) => p.type === "timeZoneName")?.value ?? timeZone;
}
