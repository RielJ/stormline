/**
 * Recent trips: the last Trips planned on this device, newest first. Stored in
 * localStorage only; the backend stays stateless (ADR-0008).
 */

export const MAX_RECENT_TRIPS = 8;

export type RecentTrip = {
  /** The Trip's URL query (`tripToSearch`), without the leading "?". */
  search: string;
  /** "Woodridge → Denver". */
  label: string;
  /** The origin's IANA time zone, for a fresh Departure time on replay. */
  timeZone: string;
  /** When it was last planned, epoch ms. */
  savedAt: number;
};

/**
 * Two entries are the same Trip when every input but the Departure time matches: a Trip
 * replanned for tomorrow is not a new Trip.
 */
function tripKey(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("depart");
  params.sort();
  return params.toString();
}

/** `trip` first, any earlier copy of the same Trip dropped, at most MAX_RECENT_TRIPS. */
export function addRecentTrip(list: readonly RecentTrip[], trip: RecentTrip): RecentTrip[] {
  const key = tripKey(trip.search);
  return [trip, ...list.filter((t) => tripKey(t.search) !== key)].slice(0, MAX_RECENT_TRIPS);
}

function isRecentTrip(value: unknown): value is RecentTrip {
  if (typeof value !== "object" || value === null) return false;
  const v: Record<string, unknown> = { ...value };
  return (
    typeof v.search === "string" &&
    typeof v.label === "string" &&
    typeof v.timeZone === "string" &&
    typeof v.savedAt === "number" &&
    Number.isFinite(v.savedAt)
  );
}

/** Stored data read back: anything malformed is dropped, never thrown. */
export function parseRecentTrips(value: unknown): RecentTrip[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecentTrip).slice(0, MAX_RECENT_TRIPS);
}

const relative = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
const STEPS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "5 minutes ago", "yesterday"; under a minute reads "just now". */
export function savedAgo(savedAt: number, now: number = Date.now()): string {
  const ms = savedAt - now;
  for (const [unit, size] of STEPS) {
    if (Math.abs(ms) >= size) return relative.format(Math.round(ms / size), unit);
  }
  return "just now";
}
