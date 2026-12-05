/**
 * Short, verified facts about how a Trip plan is built, rotated by the Waiting card while a
 * request is pending (spec: Waiting card). None of them claims that a backend stage has
 * finished.
 */
export const PRODUCT_FACTS = [
  "The app compares up to three truck Routes.",
  "Weather is assessed at each Checkpoint's ETA.",
  "Unknown means that no forecast exists. It is not Low risk.",
  "The Heatmap is preloaded after the Trip plan, so slider scrubbing never fetches.",
  "Route ranking uses forecast weather at each Checkpoint's ETA.",
] as const;

/** The fact shown `elapsedMs` after the wait began, when a new one shows every `everyMs`. */
export function factAt({ elapsedMs, everyMs }: { elapsedMs: number; everyMs: number }): string {
  const index = Math.floor(Math.max(0, elapsedMs) / everyMs) % PRODUCT_FACTS.length;
  return PRODUCT_FACTS[index] ?? PRODUCT_FACTS[0];
}
