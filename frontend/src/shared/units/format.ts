/**
 * Display units. The API speaks US units (mi, lb, mph, in/hr); these turn them into the
 * user's Unit system for display only. Pure: no store, no DOM.
 */

export type UnitSystem = "us" | "metric";

const KM_PER_MI = 1.609344;
const KG_PER_LB = 0.45359237;
const MM_PER_IN = 25.4;
const CM_PER_IN = 2.54;

function numberFormat(min: number, max: number): Intl.NumberFormat {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: min,
    maximumFractionDigits: max,
  });
}

const whole = numberFormat(0, 0);
const tenths = numberFormat(1, 1);

/** Miles in the user's distance unit, as a number. */
export function toDistance(mi: number, system: UnitSystem): number {
  return system === "metric" ? mi * KM_PER_MI : mi;
}

export function distanceUnit(system: UnitSystem): "mi" | "km" {
  return system === "metric" ? "km" : "mi";
}

/** "987 mi" / "1,588 km" */
export function distance(mi: number, system: UnitSystem): string {
  return `${whole.format(toDistance(mi, system))} ${distanceUnit(system)}`;
}

/** The whole number alone, for "in 12 mi" style sentences that place the unit themselves. */
export function distanceNumber(mi: number, system: UnitSystem): string {
  return whole.format(toDistance(mi, system));
}

/** "1,043.1 mi" / "1,678.7 km": Level miles, one decimal. */
export function levelDistance(mi: number, system: UnitSystem): string {
  return `${tenths.format(toDistance(mi, system))} ${distanceUnit(system)}`;
}

/** "mile 1,234" / "km 1,986": a point along a Route. */
export function milepost(mi: number, system: UnitSystem): string {
  return system === "metric" ? `km ${whole.format(mi * KM_PER_MI)}` : `mile ${whole.format(mi)}`;
}

/** Pounds in the user's weight unit, as a number. */
export function toWeight(lb: number, system: UnitSystem): number {
  return system === "metric" ? lb * KG_PER_LB : lb;
}

export function weightUnit(system: UnitSystem): "lb" | "kg" {
  return system === "metric" ? "kg" : "lb";
}

/** "42,000 lb" / "19,051 kg" */
export function weight(lb: number, system: UnitSystem): string {
  return `${whole.format(toWeight(lb, system))} ${weightUnit(system)}`;
}

/** The number alone, for ranges such as "35–45 mph" that place the unit once. */
export function speedNumber(mph: number, system: UnitSystem): string {
  return whole.format(system === "metric" ? mph * KM_PER_MI : mph);
}

export function speedUnit(system: UnitSystem): "mph" | "km/h" {
  return system === "metric" ? "km/h" : "mph";
}

/** "41 mph" / "66 km/h"; `digits` allows a decimal (Risk details show 35.3 mph). */
export function speed(mph: number, system: UnitSystem, digits = 0): string {
  const format = numberFormat(0, digits);
  return system === "metric"
    ? `${format.format(mph * KM_PER_MI)} km/h`
    : `${format.format(mph)} mph`;
}

const PRECIP_FORMATS = {
  us: { rain: numberFormat(2, 2), snow: numberFormat(1, 1) },
  metric: { rain: numberFormat(1, 1), snow: numberFormat(1, 1) },
  // Enough digits that an edge value such as 0.0999 never reads as the next band's 0.10.
  usPrecise: { rain: numberFormat(2, 4), snow: numberFormat(1, 2) },
  metricPrecise: { rain: numberFormat(1, 3), snow: numberFormat(1, 3) },
} as const;

/**
 * "0.10 in/hr" / "2.5 mm/hr" for rain, "1.2 in/hr" / "3.0 cm/hr" for snow. `precise` keeps
 * the extra digits Risk details need to show which side of a threshold a value is on.
 */
export function precipRate(
  inPerHr: number,
  system: UnitSystem,
  kind: "rain" | "snow",
  precise = false,
): string {
  if (system === "us") {
    const format = (precise ? PRECIP_FORMATS.usPrecise : PRECIP_FORMATS.us)[kind];
    return `${format.format(inPerHr)} in/hr`;
  }
  const format = (precise ? PRECIP_FORMATS.metricPrecise : PRECIP_FORMATS.metric)[kind];
  return kind === "rain"
    ? `${format.format(inPerHr * MM_PER_IN)} mm/hr`
    : `${format.format(inPerHr * CM_PER_IN)} cm/hr`;
}

/** A Sampling interval's label: the server's 10/25/50 mi read 16/40/80 km in metric. */
export function intervalLabel(mi: number, system: UnitSystem): string {
  return system === "metric" ? `${Math.round(mi * KM_PER_MI)} km` : `${mi} mi`;
}

/** "512.3 mi without forecast": a Route's Unknown miles, in the Level miles format. */
export function withoutForecast(unknownMi: number, system: UnitSystem): string {
  return `${levelDistance(unknownMi, system)} without forecast`;
}
