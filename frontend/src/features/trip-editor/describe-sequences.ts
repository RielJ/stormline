import type { Transition } from "motion/react";

import { EASES, type EaseName } from "@/shared/motion/easing";
import type { Sequence, SequenceStep } from "@/shared/motion/sequence";

/**
 * The Trip editor's Interpret motion (spec: Editor motion), as data for the sequence
 * controller in `shared/motion/sequence.ts`. The form is always on the page, so the only
 * motion is the highlight each prompt-derived value flashes before it settles into its
 * static "From your text" marker. None under reduced motion. Nothing here ever blocks
 * typing.
 */
export const INTERPRET = [
  { target: "highlight", at: 0, duration: 700, ease: "out" },
] as const satisfies Sequence;

/** The named step of `sequence`. */
export function stepOf(sequence: Sequence, target: string): SequenceStep {
  const step = sequence.find((s) => s.target === target);
  if (!step) throw new Error(`No ${target} step in the sequence`);
  return step;
}

/**
 * A step as a `motion/react` transition: its own timing, or its reduced variant (a jump
 * when it has none). `ease` overrides the step's curve.
 */
export function motionTransition(
  step: SequenceStep,
  { reduced, ease }: { reduced: boolean; ease?: EaseName },
): Transition {
  if (reduced) {
    return {
      duration: (step.reduced?.duration ?? 0) / 1000,
      delay: (step.reduced?.at ?? 0) / 1000,
    };
  }
  return {
    duration: step.duration / 1000,
    delay: step.at / 1000,
    ease: EASES[ease ?? step.ease].bezier,
  };
}
