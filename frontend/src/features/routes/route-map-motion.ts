import type { Transition } from "motion/react";

import { EASES } from "@/shared/motion/easing";
import type { Sequence, SequenceStep, StepTiming } from "@/shared/motion/sequence";

/**
 * The Completed Trip plan's map motion (spec: Completed Trip plan motion) as plain data. Every
 * duration for the Route restyle, the key nodes, the hover summary, the anchored Checkpoint
 * card, Show all Checkpoints and the camera lives here and nowhere else. A step with no
 * `reduced` timing jumps to its end under reduced motion; one with `reduced` keeps a short
 * opacity change. Reduced motion removes the card's scale, the dot sequence and every camera
 * move.
 */

/** Select a Route: it turns blue and thickens while the old one thins to neutral. */
export const ROUTE_SELECT: Sequence = [{ target: "restyle", at: 0, duration: 200, ease: "out" }];

/** The key nodes of the selected (or hovered) Route swap with a fade. */
export const KEY_NODES_SWAP: Sequence = [
  { target: "key-nodes", at: 0, duration: 150, ease: "out", reduced: { duration: 150 } },
];

/**
 * The hover summary opens once the pointer rests (`at`) and fades in. The highlight itself
 * is instant: the Route focus applies it at once.
 */
export const HOVER_SUMMARY: Sequence = [
  { target: "summary", at: 150, duration: 120, ease: "out", reduced: { at: 150, duration: 120 } },
];

/** A hover this soon after the last summary closed opens its summary at once. */
export const SUMMARY_REOPEN_WINDOW_MS = 500;

/** The anchored Checkpoint card grows from its marker (scale from 0.96) and fades in. */
export const CARD_OPEN: Sequence = [
  { target: "card", at: 0, duration: 180, ease: "out", reduced: { duration: 150 } },
];

/** It closes faster than it opens. */
export const CARD_CLOSE: Sequence = [
  { target: "card", at: 0, duration: 120, ease: "out", reduced: { duration: 120 } },
];

/** The scale the card grows from and shrinks back to. */
export const CARD_START_SCALE = 0.96;

/**
 * Previous and Next: the card glides with its marker and its content cross-fades; the camera
 * pans only when the next Checkpoint is off screen.
 */
export const CARD_STEP: Sequence = [
  { target: "glide", at: 0, duration: 150, ease: "out" },
  { target: "content", at: 0, duration: 150, ease: "out", reduced: { duration: 150 } },
  { target: "pan", at: 0, duration: 500, ease: "inOut" },
];

/** Show all Checkpoints: dots fade in from the origin outward over the whole step. */
export const DOTS_SHOW: Sequence = [
  { target: "dots", at: 0, duration: 300, ease: "out", reduced: { duration: 150 } },
];

/** Each dot's share of `DOTS_SHOW`; reduced motion fades them together instead. */
export const DOT_FADE_SPAN = 0.4;

/** Hiding them fades every dot together. */
export const DOTS_HIDE: Sequence = [
  { target: "dots", at: 0, duration: 150, ease: "out", reduced: { duration: 150 } },
];

/** Focus Route eases the camera to the selected Route. */
export const FOCUS_ROUTE: Sequence = [{ target: "camera", at: 0, duration: 800, ease: "inOut" }];

/** The step of `sequence` that moves `target`. */
export function stepOf(sequence: Sequence, target: string): SequenceStep {
  const step = sequence.find((s) => s.target === target);
  if (!step) throw new Error(`No ${target} step`);
  return step;
}

/** The timing a step runs on: its own, its reduced variant, or a jump (duration 0). */
export function timingOf(step: SequenceStep, reduced: boolean): StepTiming {
  if (!reduced) return step;
  if (!step.reduced) return { at: 0, duration: 0, ease: step.ease };
  return {
    at: step.reduced.at ?? 0,
    duration: step.reduced.duration,
    ease: step.reduced.ease ?? step.ease,
  };
}

/** A step as a `motion/react` transition, in seconds. */
export function motionTransition(step: SequenceStep, reduced: boolean): Transition {
  const { at, duration, ease } = timingOf(step, reduced);
  return { delay: at / 1000, duration: duration / 1000, ease: EASES[ease].bezier };
}

/** A camera move's options for `useMapCamera()`: its duration (0 under reduced motion) and ease. */
export function cameraMotion(step: SequenceStep, reduced: boolean) {
  const { duration, ease } = timingOf(step, reduced);
  return { duration, easing: EASES[ease].fn };
}
