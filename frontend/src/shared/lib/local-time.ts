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
