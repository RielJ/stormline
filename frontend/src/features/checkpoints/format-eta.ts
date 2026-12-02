const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** An ISO UTC instant as wall-clock time in `timeZone`, with the zone: "Thu, Dec 3, 10:15 AM CST". */
export function formatEta({ etaUtc, timeZone }: { etaUtc: string; timeZone: string }): string {
  return formatterFor(timeZone).format(new Date(etaUtc));
}
