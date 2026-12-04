/** "Route A", "Route B", … by rank (the API lists Routes best first). */
export function routeLabel(index: number): string {
  return `Route ${String.fromCharCode(65 + index)}`;
}

/** "13 h 34 min"; under an hour, "45 min". */
export function formatDuration(seconds: number): string {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  return `${hours} h ${String(minutes).padStart(2, "0")} min`;
}

/** "0.68", or "Unknown" without known miles; Average risk is a 0–4 Risk score. */
export function formatAvgRisk(avgRisk: number | null): string {
  return avgRisk === null ? "Unknown" : avgRisk.toFixed(2);
}
