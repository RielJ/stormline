import type { Transition } from "motion/react";

import { EASES } from "@/shared/motion/easing";
import type { Sequence, SequenceStep } from "@/shared/motion/sequence";

/**
 * Map picking's motion (spec: Map picking), as data for the sequence controller in
 * `shared/motion/sequence.ts`. Every duration of the picking flow lives here. Under reduced
 * motion each step is a short cross-fade or a jump, and the camera jumps (MapLibre).
 */

/** Under reduced motion a fade takes this long (spec: Reduced motion). */
const REDUCED_FADE = { duration: 150 } as const;

/** Start picking: the editor morphs into the pill while the veil fades and the camera eases. */
export const START_PICKING = [
  { target: "pill", at: 0, duration: 350, ease: "inOut", reduced: REDUCED_FADE },
  { target: "veil", at: 0, duration: 350, ease: "out", reduced: REDUCED_FADE },
  { target: "camera", at: 0, duration: 800, ease: "inOut" },
] as const satisfies Sequence;

/** The first click: the pin drops 12 px without a bounce, then its confirmation fades in. */
export const FIRST_PIN = [
  { target: "pin", at: 0, duration: 180, ease: "out" },
  { target: "confirmation", at: 180, duration: 150, ease: "out", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/** How far the first pin drops into place. */
export const PIN_DROP_PX = 12;

/** A later click (or Snap to road) glides the pin; the snap guide fades in. */
export const MOVE_PIN = [
  { target: "pin", at: 0, duration: 200, ease: "inOut" },
  { target: "snap-guide", at: 0, duration: 150, ease: "out", reduced: REDUCED_FADE },
  { target: "confirmation", at: 0, duration: 150, ease: "out", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/**
 * Confirm: the pin restyles, the camera fits the endpoints, and at 60 percent of that fit
 * the pill morphs back into the editor while the veil fades in.
 */
export const CONFIRM_PIN = [
  { target: "pin-style", at: 0, duration: 150, ease: "out" },
  { target: "camera", at: 0, duration: 800, ease: "inOut" },
  { target: "editor", at: 480, duration: 350, ease: "inOut", reduced: REDUCED_FADE },
  { target: "veil", at: 480, duration: 350, ease: "out", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/** Back to Trip: the start morph reverses and the provisional pin fades out. */
export const BACK_TO_TRIP = [
  { target: "pill", at: 0, duration: 300, ease: "inOut", reduced: REDUCED_FADE },
  { target: "pin", at: 0, duration: 120, ease: "out", reduced: { duration: 120 } },
] as const satisfies Sequence;

/** The named step of `sequence`. */
export function stepOf(sequence: Sequence, target: string): SequenceStep {
  const step = sequence.find((s) => s.target === target);
  if (!step) throw new Error(`No ${target} step in the sequence`);
  return step;
}

/** A step's timing as a CSS `transition` value for `property`. */
export function cssTransition(step: SequenceStep, property: string): string {
  return `${property} ${step.duration}ms var(${EASES[step.ease].cssVar}) ${step.at}ms`;
}

/** A step's timing as `motion/react` transition options (seconds). */
export function motionTransition(step: SequenceStep, reducedMotion: boolean): Transition {
  if (reducedMotion) {
    return {
      duration: (step.reduced?.duration ?? 0) / 1000,
      delay: (step.reduced?.at ?? 0) / 1000,
    };
  }
  return { duration: step.duration / 1000, delay: step.at / 1000, ease: EASES[step.ease].bezier };
}

/** A step's timing for a `useMapCamera()` move: its duration and the MapLibre easing. */
export function cameraMotion(step: SequenceStep): {
  duration: number;
  easing: (t: number) => number;
} {
  return { duration: step.duration, easing: EASES[step.ease].fn };
}
