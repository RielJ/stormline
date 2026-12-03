// Pure Slider hour helpers. `node --test` imports this file directly, so it may import
// values only from relative siblings with the `.ts` extension (see playback-hour.test.ts).

/** The last Slider hour: 48 hours after the Departure time. */
export const MAX_SLIDER_HOUR = 48;

/**
 * A Slider hour inside 0..48, keeping fractions (playback moves through hours smoothly).
 * Anything that is not a finite number becomes hour 0.
 */
export function clampHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  return Math.min(MAX_SLIDER_HOUR, Math.max(0, hour));
}

/** The whole Slider hour a fractional hour falls in: what the slider shows. */
export function wholeHour(hour: number): number {
  return Math.floor(clampHour(hour));
}

/** `steps` whole hours on from the whole hour shown, stopping at 0 and 48. */
export function stepHour(hour: number, steps: number): number {
  return clampHour(wholeHour(hour) + Math.trunc(steps));
}
