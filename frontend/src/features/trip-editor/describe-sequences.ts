import type { Transition } from "motion/react";

import { EASES, type EaseName } from "@/shared/motion/easing";
import type { Sequence, SequenceStep } from "@/shared/motion/sequence";

/**
 * The Trip editor's Describe motion (spec: Editor motion), as data for the sequence
 * controller in `shared/motion/sequence.ts`. Every duration of the mode switch and of
 * Interpret lives here. Under reduced motion each step is a short cross-fade with no
 * stagger, or a jump. Nothing here ever blocks typing: the command bar stays mounted and
 * editable through every step.
 */

/** Under reduced motion a fade takes this long (spec: Reduced motion). */
const REDUCED_FADE = { duration: 150 } as const;

/**
 * Mode switch: the indicator slides, the card morphs to the new height, the old content
 * fades out and the new content fades in from a 2 px blur. On a phone the sheet morphs on
 * the drawer curve (`SHEET_EASE`). The old content leaves at once under reduced motion,
 * so only one copy of each field is ever on the page then.
 */
export const MODE_SWITCH = [
  { target: "indicator", at: 0, duration: 200, ease: "inOut" },
  { target: "card", at: 0, duration: 250, ease: "inOut" },
  { target: "content-out", at: 0, duration: 120, ease: "out", reduced: { duration: 0 } },
  { target: "content-in", at: 0, duration: 180, ease: "out", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/** The phone sheet's height morph runs on the drawer curve instead of `--ease-in-out`. */
export const SHEET_EASE: EaseName = "drawer";

/** How far the new content starts out of focus. */
export const CONTENT_BLUR_PX = 2;

/**
 * Interpret: the proposal expands under the command bar, its fields fade in one after the
 * other from the top, and each prompt-derived value flashes a highlight that settles into
 * its static "From your text" marker. A second Interpret starts from the current frame.
 */
export const INTERPRET = [
  { target: "proposal", at: 0, duration: 250, ease: "inOut" },
  { target: "field", at: 60, duration: 180, ease: "out", reduced: REDUCED_FADE },
  { target: "highlight", at: 250, duration: 700, ease: "out" },
] as const satisfies Sequence;

/** The gap between two proposal fields' fade-ins, top to bottom. */
export const FIELD_STAGGER_MS = 40;

/** How far each proposal field rises while it fades in. */
export const FIELD_RISE_PX = 4;

/** The named step of `sequence`. */
export function stepOf(sequence: Sequence, target: string): SequenceStep {
  const step = sequence.find((s) => s.target === target);
  if (!step) throw new Error(`No ${target} step in the sequence`);
  return step;
}

/**
 * A step as a `motion/react` transition: its own timing, or its reduced variant (a jump
 * when it has none). `ease` overrides the step's curve (the phone sheet's drawer).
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

/** The delay of the `index`th proposal field (0 at the top); none under reduced motion. */
export function fieldDelayMs(index: number, reduced: boolean): number {
  return reduced ? 0 : stepOf(INTERPRET, "field").at + index * FIELD_STAGGER_MS;
}
