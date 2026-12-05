/**
 * Recent trips: the last Trips submitted on this device, newest first, whether or not they
 * planned. Stored in localStorage only; the backend stays stateless (ADR-0008).
 */

export const MAX_RECENT_TRIPS = 8;

/**
 * How a Recent trip's last planning action ended: it planned, it failed, or it never
 * finished (still planning, or left before the Trip plan arrived).
 */
export type RecentTripStatus = "planned" | "failed" | "unfinished";

const STATUSES: readonly RecentTripStatus[] = ["planned", "failed", "unfinished"];

export type RecentTrip = {
  /** The Trip's URL query (`tripToSearch`), without the leading "?". */
  search: string;
  /** "Woodridge → Denver". */
  label: string;
  /** The origin's IANA time zone, for a fresh Departure time on replay. */
  timeZone: string;
  /** When it was last submitted, epoch ms. */
  savedAt: number;
  status: RecentTripStatus;
};

/**
 * Two entries are the same Trip when every input but the Departure time matches: a Trip
 * replanned for tomorrow is not a new Trip.
 */
export function tripKey(search: string): string {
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

/** The list without `search`'s Trip. */
export function removeRecentTrip(list: readonly RecentTrip[], search: string): RecentTrip[] {
  const key = tripKey(search);
  return list.filter((t) => tripKey(t.search) !== key);
}

/**
 * The list with `search`'s Trip changed by `patch`, in place. A Trip no longer listed
 * (removed while it was planning) stays out.
 */
export function updateRecentTrip(
  list: readonly RecentTrip[],
  search: string,
  patch: Partial<Pick<RecentTrip, "status" | "timeZone">>,
): RecentTrip[] {
  const key = tripKey(search);
  return list.map((t) => (tripKey(t.search) === key ? { ...t, ...patch } : t));
}

function asStatus(value: unknown): RecentTripStatus | null {
  return STATUSES.find((s) => s === value) ?? null;
}

/** One stored entry, or null when malformed. Entries saved before statuses existed planned. */
function parseRecentTrip(value: unknown): RecentTrip | null {
  if (typeof value !== "object" || value === null) return null;
  const v: Record<string, unknown> = { ...value };
  if (
    typeof v.search !== "string" ||
    typeof v.label !== "string" ||
    typeof v.timeZone !== "string" ||
    typeof v.savedAt !== "number" ||
    !Number.isFinite(v.savedAt)
  ) {
    return null;
  }
  const status = v.status === undefined ? "planned" : asStatus(v.status);
  if (status === null) return null;
  return { search: v.search, label: v.label, timeZone: v.timeZone, savedAt: v.savedAt, status };
}

/** Stored data read back: anything malformed is dropped, never thrown. */
export function parseRecentTrips(value: unknown): RecentTrip[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(parseRecentTrip)
    .filter((t) => t !== null)
    .slice(0, MAX_RECENT_TRIPS);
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
