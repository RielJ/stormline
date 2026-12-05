import { EASES } from "@/shared/motion/easing";
import type { SequenceStep } from "@/shared/motion/sequence";

/**
 * Entering Waiting, the Waiting card's own motion and the failure card's morphs (spec:
 * Entering Waiting, Waiting card motion, Failure), as data for the sequence controller in
 * `shared/motion/sequence.ts`. Every duration of the Waiting state lives here. Under reduced
 * motion every step starts at once and fades are the short reduced fades.
 */

/** Under reduced motion a fade takes this long (spec: Reduced motion). */
const REDUCED_FADE = { duration: 150 } as const;

/**
 * The targets `reveal-controller.ts` and the Waiting card act on:
 * - `editor-exit` (planning actions) / `hero-exit` (Run demo): what the Waiting card replaces.
 * - `ambient`: the veil, micro-trips and weather pockets fade out.
 * - `camera`: the camera fits both endpoints through `useMapCamera()`.
 * - `pins`: endpoint pins not yet on the map drop in with the picking drop.
 * - `card`: the Waiting card enters, scaling from 0.97 to 1 with a fade.
 */
export type WaitingTarget = "editor-exit" | "hero-exit" | "ambient" | "camera" | "pins" | "card";

export type WaitingSequence = readonly (SequenceStep & { target: WaitingTarget })[];

/** Plan Trip, Plan this Trip, Re-plan Trip and Update forecast: the editor becomes the card. */
export const ENTER_WAITING = [
  { target: "editor-exit", at: 0, duration: 350, ease: "inOut", reduced: REDUCED_FADE },
  { target: "card", at: 0, duration: 350, ease: "inOut", reduced: REDUCED_FADE },
  { target: "ambient", at: 0, duration: 400, ease: "out", reduced: REDUCED_FADE },
  { target: "camera", at: 0, duration: 1100, ease: "inOut" },
  { target: "pins", at: 550, duration: 180, ease: "out" },
] as const satisfies WaitingSequence;

/** Run demo has no editor to morph: the chooser leaves, the camera moves, then the card. */
export const ENTER_WAITING_DEMO = [
  { target: "hero-exit", at: 0, duration: 150, ease: "out" },
  { target: "ambient", at: 0, duration: 400, ease: "out", reduced: REDUCED_FADE },
  { target: "camera", at: 150, duration: 1100, ease: "inOut" },
  { target: "pins", at: 700, duration: 180, ease: "out" },
  { target: "card", at: 900, duration: 250, ease: "out", reduced: REDUCED_FADE },
] as const satisfies WaitingSequence;

/** The step of `sequence` for `target`. */
export function waitingStep(sequence: WaitingSequence, target: WaitingTarget): SequenceStep {
  const step = sequence.find((s) => s.target === target);
  if (!step) throw new Error(`No ${target} step in the Waiting sequence`);
  return step;
}

/** A `motion/react` transition for one step: its delay, length and curve, or its reduced fade. */
export function stepTransition(
  step: Omit<SequenceStep, "target">,
  reducedMotion: boolean,
): { delay: number; duration: number; ease: readonly [number, number, number, number] } {
  const ease = EASES[step.ease].bezier;
  if (!reducedMotion) return { delay: step.at / 1000, duration: step.duration / 1000, ease };
  return {
    delay: (step.reduced?.at ?? 0) / 1000,
    duration: (step.reduced?.duration ?? 0) / 1000,
    ease,
  };
}

/** Run demo's endpoint pins drop at their step (motion runs only with motion on). */
export const PIN_DROP = (() => {
  const step = waitingStep(ENTER_WAITING_DEMO, "pins");
  return { at: step.at, duration: step.duration, bezier: EASES[step.ease].bezier };
})();

/** The Waiting card's scale as it enters (spec: 0.97 to 1). */
export const CARD_ENTER_SCALE = 0.97;

/** The Waiting card stays at least this long, unless reduced motion asks otherwise. */
export const WAITING_MINIMUM_MS = 600;

/** The Waiting card's ongoing motion. */
export const WAITING_CARD_MOTION = {
  /** A new product fact every 4 s: the old fades out, the new rises 6 px and fades in. */
  fact: { everyMs: 4000, risePx: 6, step: { at: 0, duration: 250, ease: "out" } },
  /** The elapsed time ticks once per second. */
  tickMs: 1000,
  /** One slide of the thin indeterminate bar, linear. */
  barMs: 1400,
  /** The Waiting card leaves as the reveal starts. */
  exit: { at: 0, duration: 150, ease: "out" },
} as const satisfies {
  fact: { everyMs: number; risePx: number; step: Omit<SequenceStep, "target"> };
  tickMs: number;
  barMs: number;
  exit: Omit<SequenceStep, "target">;
};

/**
 * The failure card's morphs (spec: Failure): the card's height morphs and its content
 * cross-fades; the icon and title change colour. Return to previous plan exits the card.
 */
export const FAILURE_MOTION = {
  height: { at: 0, duration: 250, ease: "inOut" },
  content: { at: 0, duration: 250, ease: "out" },
  tint: { at: 0, duration: 150, ease: "out" },
  exit: { at: 0, duration: 150, ease: "out" },
} as const satisfies Record<string, Omit<SequenceStep, "target">>;
