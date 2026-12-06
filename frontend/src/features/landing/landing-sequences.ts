import type { TargetAndTransition, Transition } from "motion/react";
import type { CSSProperties } from "react";

import { EASES, cssEase } from "@/shared/motion/easing";
import type { Sequence, SequenceStep } from "@/shared/motion/sequence";

/**
 * The landing's motion (spec: Landing first load, Plan a Trip), as data for the sequence
 * controller in `shared/motion/sequence.ts`. Every duration of the landing lives here, so
 * 07 can replay and reverse the same steps. Under reduced motion each step is a short
 * opacity fade with no stagger.
 */

/** The hero's four parts, top to bottom. Each sequence step targets one of them. */
export const HERO_PARTS = ["mark", "headline", "explanation", "actions"] as const;
export type HeroPart = (typeof HERO_PARTS)[number];

/** How far a hero part rises into place, and how out of focus it starts. */
export const HERO_RISE_PX = 12;
export const HERO_BLUR_PX = 4;

/** Under reduced motion a fade takes this long (spec: Reduced motion). */
const REDUCED_FADE = { duration: 150 } as const;

/**
 * Hero entrance: the four parts start 100 ms apart, each rising 12 px from opacity 0 and a
 * 4 px blur over 300 ms. The actions take clicks from their first visible frame.
 */
export const HERO_ENTER = HERO_PARTS.map((target, index) => ({
  target,
  at: index * 100,
  duration: 300,
  ease: "out",
  reduced: REDUCED_FADE,
})) satisfies Sequence;

/**
 * Hero exit (07's Plan a Trip transition): the parts leave in reverse order, 40 ms apart,
 * each fading, blurring 4 px and lifting 12 px over 150 ms.
 */
export const HERO_EXIT = HERO_PARTS.toReversed().map((target, index) => ({
  target,
  at: index * 40,
  duration: 150,
  ease: "out",
  reduced: REDUCED_FADE,
})) satisfies Sequence;

/**
 * Run demo: the chooser and the hero are gone within 150 ms. The popover's own close
 * (shared/ui/popover, 120 ms) fits inside it.
 */
export const RUN_DEMO_EXIT = HERO_PARTS.map((target) => ({
  target,
  at: 0,
  duration: 150,
  ease: "out",
  reduced: REDUCED_FADE,
})) satisfies Sequence;

/**
 * The micro-trips and weather pockets fade in from 400 ms to 1900 ms of the first load,
 * through 08's `fadeAmbient`.
 */
export const AMBIENT_ENTER = [
  { target: "ambient", at: 400, duration: 1500, ease: "out", reduced: { duration: 200 } },
] as const satisfies Sequence;

/**
 * The hero's glass card: it fades in with the first part (the mark) and fades out with the
 * last part to leave (the mark again), so the parts never show without it. Opacity only:
 * a blur on the card would blur its backdrop too.
 */
export function heroCardEnter(reduced: boolean): TargetAndTransition {
  return { opacity: 1, transition: motionTransition(stepOf(HERO_ENTER, "mark"), reduced) };
}

export function heroCardExitOf({
  exit,
  reduced,
}: {
  exit: HeroExit;
  reduced: boolean;
}): TargetAndTransition {
  if (exit === "cut") return { opacity: 0, transition: { duration: 0 } };
  const sequence = exit === "demo" ? RUN_DEMO_EXIT : HERO_EXIT;
  return { opacity: 0, transition: motionTransition(stepOf(sequence, "mark"), reduced) };
}

/**
 * The phone chooser sheet rises on the drawer curve. Its timing is set here, not in
 * `shared/ui/dialog.tsx`; it leaves faster than it comes. The rows do not stagger.
 */
export const CHOOSER_SHEET = [
  { target: "sheet-in", at: 0, duration: 300, ease: "drawer", reduced: REDUCED_FADE },
  { target: "sheet-out", at: 0, duration: 200, ease: "drawer", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/** The named step of `sequence`. */
export function stepOf(sequence: Sequence, target: string): SequenceStep {
  const step = sequence.find((s) => s.target === target);
  if (!step) throw new Error(`No ${target} step in the sequence`);
  return step;
}

/** A step's timing under the current motion preference (reduced: no delay, its fade). */
export function stepTiming(
  step: SequenceStep,
  reduced: boolean,
): { delayMs: number; durationMs: number } {
  if (!reduced) return { delayMs: step.at, durationMs: step.duration };
  return { delayMs: step.reduced?.at ?? 0, durationMs: step.reduced?.duration ?? 0 };
}

/** A step as a `motion/react` transition. */
export function motionTransition(step: SequenceStep, reduced: boolean): Transition {
  const { delayMs, durationMs } = stepTiming(step, reduced);
  return {
    duration: durationMs / 1000,
    delay: delayMs / 1000,
    ease: EASES[step.ease].bezier,
  };
}

/** How the hero leaves: a hard cut (Plan a Trip), the Run demo exit, or 07's full exit. */
export type HeroExit = "cut" | "demo" | "full";

/** A hero part away from its resting place: transparent, out of focus and below it. */
export function heroAway(reduced: boolean, lift: 1 | -1 = 1): TargetAndTransition {
  return reduced
    ? { opacity: 0 }
    : { opacity: 0, y: lift * HERO_RISE_PX, filter: `blur(${HERO_BLUR_PX}px)` };
}

/** A hero part at rest. */
export function heroRest(reduced: boolean): TargetAndTransition {
  return reduced ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" };
}

/** The exit of one hero part: none for a cut, else its step of the exit sequence. */
export function heroExitOf({
  part,
  exit,
  reduced,
}: {
  part: HeroPart;
  exit: HeroExit;
  reduced: boolean;
}): TargetAndTransition {
  if (exit === "cut") return { opacity: 0, transition: { duration: 0 } };
  const sequence = exit === "demo" ? RUN_DEMO_EXIT : HERO_EXIT;
  // Exits lift: the part rises 12 px as it goes.
  return {
    ...heroAway(reduced, -1),
    transition: motionTransition(stepOf(sequence, part), reduced),
  };
}

/**
 * The phone sheet's animation as CSS custom properties for `tw-animate-css` (its
 * `--tw-animation-duration` and `--tw-ease`), open or closing.
 */
export function sheetAnimationStyle({
  open,
  reduced,
}: {
  open: boolean;
  reduced: boolean;
}): CSSProperties &
  Record<"--tw-animation-duration" | "--tw-ease" | "--tw-enter-scale" | "--tw-exit-scale", string> {
  const step = stepOf(CHOOSER_SHEET, open ? "sheet-in" : "sheet-out");
  return {
    "--tw-animation-duration": `${stepTiming(step, reduced).durationMs}ms`,
    "--tw-ease": cssEase(step.ease),
    // The sheet rises instead of the dialog's zoom.
    "--tw-enter-scale": "1",
    "--tw-exit-scale": "1",
  };
}
