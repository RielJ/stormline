import type { TargetAndTransition, Transition } from "motion/react";

import { EASES } from "@/shared/motion/easing";
import type { Sequence, SequenceStep } from "@/shared/motion/sequence";
import { SURFACE_ENTER } from "@/features/reveal/reveal-sequences";

/**
 * The Planned layout's motion (spec: Reveal, Playback, Edit Trip and Cancel), as data for
 * `shared/motion/sequence.ts`. Every duration of the layout lives here.
 *
 * Targets:
 * - `planned-left`: the Trip card region, which leaves by the left edge.
 * - `planned-right`: the right column (demo banner and Route decision), by the right edge.
 * - `planned-dock`: the Day Shift dock, by the bottom edge.
 * - `planned-pill`: the forecast source pill above the dock, by the bottom edge with it.
 * - `map-layers`: every deck.gl layer of the Trip plan (Routes, Checkpoints, the Heatmap).
 * - `trip-card`: the Trip card's shell as it collapses to its pill and back.
 *
 * Under reduced motion each slide or morph is a 150 ms opacity cross-fade, all at once.
 */

/** A region of the Planned layout that can leave the screen. */
export type RegionTarget = "planned-left" | "planned-right" | "planned-dock" | "planned-pill";

/** The side cards' targets, in the order they come back (the reveal's order). */
export type SideCardTarget = "planned-left" | "planned-right";

/** Why a region is off screen: a playback runs, or the Trip editor is open over the plan. */
export type HiddenBy = "playback" | "edit";

/** A cross-fade instead of the slide, with no stagger (spec: Reduced motion). */
const REDUCED_FADE = { duration: 150 } as const;

/**
 * The surface entrance on 09's surfaces-enter signal (spec: Reveal): each surface slides
 * 24 px from its own edge and fades in over 420 ms, 90 ms after the one before, in this
 * order. `RevealSurface` plays it; the layout gives each region its turn from here. The
 * forecast pill enters with the dock. Slots filled later (13, 15a, 15b) inherit their
 * region's turn.
 */
export const SURFACES_ENTER = ["demo-banner", "planned-left", "planned-right", "planned-dock"].map(
  (target, order) => ({
    target,
    at: order * SURFACE_ENTER.staggerMs,
    duration: SURFACE_ENTER.duration,
    ease: SURFACE_ENTER.ease,
    reduced: SURFACE_ENTER.reduced,
  }),
) satisfies Sequence;

/** A region's turn in the surface entrance (`RevealSurface`'s `order`). */
export const ENTER_ORDER = {
  "demo-banner": 0,
  "planned-left": 1,
  "planned-right": 2,
  "planned-dock": 3,
  "planned-pill": 3,
} as const;

/** Drive Route and Play all: both side cards slide out to their edges in 200 ms. */
export const SIDE_CARDS_OUT = [
  { target: "planned-left", at: 0, duration: 200, ease: "inOut", reduced: REDUCED_FADE },
  { target: "planned-right", at: 0, duration: 200, ease: "inOut", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/** Exit: the side cards slide back in, 90 ms apart. */
export const SIDE_CARDS_BACK = [
  { target: "planned-left", at: 0, duration: 200, ease: "out", reduced: REDUCED_FADE },
  { target: "planned-right", at: 90, duration: 200, ease: "out", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/**
 * Edit Trip and Plan another Trip (spec: Edit Trip and Cancel): the cards and the dock
 * slide out to their edges in 150 ms while the map layers fade out in 250 ms. The camera
 * and both endpoint pins stay; the veil and the editor enter on their own (04a, 250 ms).
 */
export const EDIT_OUT = [
  { target: "planned-left", at: 0, duration: 150, ease: "out", reduced: REDUCED_FADE },
  { target: "planned-right", at: 0, duration: 150, ease: "out", reduced: REDUCED_FADE },
  { target: "planned-dock", at: 0, duration: 150, ease: "out", reduced: REDUCED_FADE },
  { target: "planned-pill", at: 0, duration: 150, ease: "out", reduced: REDUCED_FADE },
  { target: "map-layers", at: 0, duration: 250, ease: "out", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/**
 * Cancel: the editor exits in 150 ms, then the map layers and every region fade back in
 * 250 ms, together. The reveal never replays.
 */
export const EDIT_BACK = [
  { target: "planned-left", at: 150, duration: 250, ease: "out", reduced: REDUCED_FADE },
  { target: "planned-right", at: 150, duration: 250, ease: "out", reduced: REDUCED_FADE },
  { target: "planned-dock", at: 150, duration: 250, ease: "out", reduced: REDUCED_FADE },
  { target: "planned-pill", at: 150, duration: 250, ease: "out", reduced: REDUCED_FADE },
  { target: "map-layers", at: 150, duration: 250, ease: "out", reduced: REDUCED_FADE },
] as const satisfies Sequence;

/** The Trip card collapses to its pill and back in 300 ms (a `layoutId` morph). */
export const TRIP_CARD_COLLAPSE = [
  { target: "trip-card", at: 0, duration: 300, ease: "inOut", reduced: { duration: 180 } },
] as const satisfies Sequence;

/**
 * How far a region travels: its own size plus the gap to the screen edge and its shadow,
 * so it leaves the viewport entirely.
 */
const OFF_EDGE: Record<RegionTarget, { x: string | number; y: string | number }> = {
  "planned-left": { x: "calc(-100% - 40px)", y: 0 },
  "planned-right": { x: "calc(100% + 40px)", y: 0 },
  "planned-dock": { x: 0, y: "calc(100% + 16px)" },
  "planned-pill": { x: 0, y: "calc(100% + var(--dock-reach) + 48px)" },
};

export function stepOf(sequence: Sequence, target: string): SequenceStep {
  const step = sequence.find((s) => s.target === target);
  if (!step) throw new Error(`No ${target} step in the sequence`);
  return step;
}

/** A step's timing under the current motion preference, in ms. */
export function timingOf(
  step: SequenceStep,
  reduced: boolean,
): { at: number; duration: number; ease: SequenceStep["ease"] } {
  if (!reduced) return { at: step.at, duration: step.duration, ease: step.ease };
  const fade = step.reduced ?? { duration: 0 };
  return { at: fade.at ?? 0, duration: fade.duration, ease: fade.ease ?? step.ease };
}

/** A step as a `motion/react` transition, under the current motion preference. */
function transitionOf(step: SequenceStep, reduced: boolean): Transition {
  const { at, duration, ease } = timingOf(step, reduced);
  return { delay: at / 1000, duration: duration / 1000, ease: EASES[ease].bezier };
}

/**
 * A region's `animate` target. Hidden: it slides (or fades) out, then turns `hidden` so
 * nothing in it is drawn, announced or reachable. Shown: it turns visible at once and
 * comes back on its turn: sliding after a playback, fading after the Trip editor.
 */
export function regionMotion({
  target,
  hiddenBy,
  backFrom,
  reduced,
}: {
  target: RegionTarget;
  /** Why it is hidden now, or null when it shows. */
  hiddenBy: HiddenBy | null;
  /** What hid it last, which sets how it comes back. */
  backFrom: HiddenBy;
  reduced: boolean;
}): TargetAndTransition {
  const off = reduced ? { x: 0, y: 0 } : OFF_EDGE[target];
  if (hiddenBy) {
    const out = hiddenBy === "edit" ? EDIT_OUT : SIDE_CARDS_OUT;
    return {
      opacity: 0,
      ...off,
      transition: transitionOf(stepOf(out, target), reduced),
      transitionEnd: { visibility: "hidden" },
    };
  }
  // The dock and the pill stay through a playback: they only ever come back from the editor.
  const sideCard = target === "planned-left" || target === "planned-right";
  if (backFrom === "edit" || !sideCard) {
    // A fade in place: the region jumps back to its spot while still transparent.
    const fade = transitionOf(stepOf(EDIT_BACK, target), reduced);
    return {
      opacity: 1,
      x: 0,
      y: 0,
      visibility: "visible",
      transition: { ...fade, x: { duration: 0 }, y: { duration: 0 } },
    };
  }
  return {
    opacity: 1,
    x: 0,
    y: 0,
    visibility: "visible",
    transition: transitionOf(stepOf(SIDE_CARDS_BACK, target), reduced),
  };
}

/** A side card's `animate` target around a playback (12a's contract; see `regionMotion`). */
export function sideCardMotion({
  target,
  hidden,
  reduced,
}: {
  target: SideCardTarget;
  hidden: boolean;
  reduced: boolean;
}): TargetAndTransition {
  return regionMotion({
    target,
    hiddenBy: hidden ? "playback" : null,
    backFrom: "playback",
    reduced,
  });
}

/** The Trip card's collapse as `motion/react` transitions: the shell's morph and the content fade. */
export function tripCardCollapseMotion(reduced: boolean): {
  layout: Transition;
  content: Transition;
} {
  const step = stepOf(TRIP_CARD_COLLAPSE, "trip-card");
  const morph = transitionOf(step, false);
  if (!reduced) return { layout: morph, content: morph };
  // Reduced motion: no morph (MotionConfig drops layout animation), only the cross-fade.
  return { layout: { duration: 0 }, content: transitionOf(step, true) };
}
