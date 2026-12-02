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
