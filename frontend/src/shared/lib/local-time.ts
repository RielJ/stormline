/** Wall-clock date-time strings ("YYYY-MM-DDTHH:mm") in an IANA time zone. */

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((p) => p.type === type)?.value ?? "00";
}

/** `date` as a wall-clock string in `timeZone`. */
export function toLocalInput(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const day = [part(parts, "year"), part(parts, "month"), part(parts, "day")].join("-");
  const time = [part(parts, "hour"), part(parts, "minute")].join(":");
  return `${day}T${time}`;
}

/** The start of the next full hour, as a wall-clock string in `timeZone`. */
export function nextHourLocal(timeZone: string, now: Date = new Date()): string {
  const next = new Date(now);
  next.setUTCMinutes(0, 0, 0);
  next.setUTCHours(next.getUTCHours() + 1);
  return toLocalInput(next, timeZone);
}

/** A wall-clock string's fields as if it were UTC, in ms. */
function wallClockAsUtc(local: string): number {
  const [day = "", time = ""] = local.split("T");
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return Date.UTC(year, month - 1, date, hour, minute);
}

/**
 * The instant a wall-clock string in `timeZone` names. An hour skipped by a daylight-saving
 * change resolves to an instant next to it.
 */
export function wallClockInstant(local: string, timeZone: string): Date {
  const asUtc = wallClockAsUtc(local);
  // The zone's offset at a guess, then again at the corrected instant (it can differ there).
  const offsetAt = (instant: number) =>
    wallClockAsUtc(toLocalInput(new Date(instant), timeZone)) - instant;
  const first = asUtc - offsetAt(asUtc);
  return new Date(asUtc - offsetAt(first));
}

type PlannedAtOptions = {
  /** Lead with the short weekday ("Thu 9:12 AM CDT"); false gives "9:12 AM CDT". */
  weekday: boolean;
  /** The zone to read it in; the viewer's own zone by default. */
  timeZone?: string;
};

/**
 * When a Trip plan was created (`forecast.planned_at`), in the viewer's local time with a
 * time-zone abbreviation: "Thu 9:12 AM CDT", or "9:12 AM CDT" without the weekday. The
 * Trip card's header and the forecast source pill read it. Null for a value that is not a
 * date-time.
 */
export function formatPlannedAt(
  iso: string,
  { weekday, timeZone }: PlannedAtOptions,
): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    weekday: weekday ? "short" : undefined,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  }).formatToParts(date);
  // Built from the parts, so the separators are plain spaces (newer ICU puts U+202F before AM).
  const of = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  const clock = [`${of("hour")}:${of("minute")}`, of("dayPeriod"), of("timeZoneName")].join(" ");
  return weekday ? `${of("weekday")} ${clock}` : clock;
}
