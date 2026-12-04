import type { IntervalMi, Place, PlanRequest, Scenario } from "@/shared/api/types";
import type { TripInputs } from "@/features/trip-form/trip-store";

/**
 * Trip inputs <-> URL query string (ADR-0008: Trip inputs live in the URL).
 *
 *   ?from=Woodridge%2C+IL&from_at=41.747,-88.0503&to=Denver%2C+CO&to_at=39.7392,-104.9903
 *    &depart=2026-12-03T08:00&load=42000&interval=25&hos=1&scenario=live
 *    [&driven=5&since_break=3]   (only for a driver part-way into a shift)
 *
 * A URL is complete when it has both places and the Departure time; the other inputs fall
 * back to their defaults. The server validates every value when it plans.
 */

const INTERVALS: readonly IntervalMi[] = [10, 25, 50];
const SCENARIOS: readonly Scenario[] = ["live", "stress"];
const WALL_CLOCK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
/** One shift (ADR-0007): an Off-duty period after 11 h of driving, a Break after 8 h. */
export const MAX_DRIVEN_H = 11;
export const MAX_SINCE_BREAK_H = 8;

/** Hours from 0 to `max` under `key`, or null when absent or out of range. */
function readHours(params: URLSearchParams, key: string, max: number): number | null {
  const text = params.get(key);
  if (text === null || text.trim() === "") return null;
  const hours = Number(text);
  return Number.isFinite(hours) && hours >= 0 && hours <= max ? hours : null;
}

function formatCoordinate(n: number): string {
  // 5 decimals is about 1 m: enough to replay the same Trip, short enough to share.
  return String(Number(n.toFixed(5)));
}

function writePlace(params: URLSearchParams, key: "from" | "to", place: Place): void {
  params.set(key, place.label);
  params.set(`${key}_at`, `${formatCoordinate(place.lat)},${formatCoordinate(place.lon)}`);
}

function readPlace(params: URLSearchParams, key: "from" | "to"): Place | null {
  const label = params.get(key)?.trim();
  const [latText, lonText, ...rest] = (params.get(`${key}_at`) ?? "").split(",");
  if (!label || rest.length > 0 || !latText || !lonText) return null;
  const lat = Number(latText);
  const lon = Number(lonText);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { label, lat, lon };
}

/** The query string for a complete Trip. */
export function tripToSearch(request: PlanRequest): string {
  const params = new URLSearchParams();
  writePlace(params, "from", request.origin);
  writePlace(params, "to", request.destination);
  params.set("depart", request.departure_local);
  params.set("load", String(request.load_lb));
  params.set("interval", String(request.interval_mi));
  params.set("hos", request.hos ? "1" : "0");
  if (request.hos_driven_h) params.set("driven", String(request.hos_driven_h));
  if (request.hos_since_break_h) params.set("since_break", String(request.hos_since_break_h));
  params.set("scenario", request.scenario);
  return params.toString();
}

/** Trip inputs from a query string, or null unless both places and the departure are there. */
export function tripFromSearch(search: string): Partial<TripInputs> | null {
  const params = new URLSearchParams(search);
  const origin = readPlace(params, "from");
  const destination = readPlace(params, "to");
  const departureLocal = params.get("depart");
  if (!origin || !destination || !departureLocal || !WALL_CLOCK.test(departureLocal)) {
    return null;
  }

  const inputs: Partial<TripInputs> = { origin, destination, departureLocal };
  const load = Number(params.get("load") ?? Number.NaN);
  if (params.has("load") && Number.isInteger(load)) inputs.loadLb = load;
  const interval = INTERVALS.find((mi) => String(mi) === params.get("interval"));
  if (interval !== undefined) inputs.intervalMi = interval;
  const hos = params.get("hos");
  if (hos === "1" || hos === "0") inputs.hos = hos === "1";
  const driven = readHours(params, "driven", MAX_DRIVEN_H);
  if (driven !== null) inputs.hosDrivenH = driven;
  const sinceBreak = readHours(params, "since_break", MAX_SINCE_BREAK_H);
  if (sinceBreak !== null) inputs.hosSinceBreakH = Math.min(sinceBreak, driven ?? 0);
  const scenario = SCENARIOS.find((s) => s === params.get("scenario"));
  if (scenario !== undefined) inputs.scenario = scenario;
  return inputs;
}
