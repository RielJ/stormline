/** "Route A", "Route B", … by rank (the API lists Routes best first). */
export function routeLabel(index: number): string {
  return `Route ${String.fromCharCode(65 + index)}`;
}

const miles = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** "987 mi" */
export function formatDistanceMi(distanceMi: number): string {
  return `${miles.format(distanceMi)} mi`;
}

/** "13 h 34 min"; under an hour, "45 min". */
export function formatDuration(seconds: number): string {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  return `${hours} h ${String(minutes).padStart(2, "0")} min`;
}

const tenths = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** "1,043.1 mi"; Level miles come rounded to 0.1 mi from the API. */
export function formatLevelMiles(mi: number): string {
  return `${tenths.format(mi)} mi`;
}

/** "512.3 mi without forecast": a Route's Unknown miles, in the Level miles format. */
export function formatMilesWithoutForecast(unknownMi: number): string {
  return `${formatLevelMiles(unknownMi)} without forecast`;
}

/** "0.68", or "Unknown" without known miles; Average risk is a 0–4 Risk score. */
export function formatAvgRisk(avgRisk: number | null): string {
  return avgRisk === null ? "Unknown" : avgRisk.toFixed(2);
}
