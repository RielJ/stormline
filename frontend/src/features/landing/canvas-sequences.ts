import type { Sequence, SequenceStep } from "@/shared/motion/sequence";
import { HERO_ENTER, HERO_EXIT } from "@/features/landing/landing-sequences";

/**
 * The canvas between the landing and the planner (spec: Plan a Trip, Returning to the
 * landing), as data for the sequence controller in `shared/motion/sequence.ts`. Every
 * duration of the two transitions lives here; `canvas-transition.ts` maps each target to
 * what it starts. Under reduced motion every step starts at once: the camera cuts and the
 * entrances are the short fades their components already run.
 */

/** The longest of a sequence's steps, end to end. */
function lengthOf(sequence: Sequence): number {
  return Math.max(0, ...sequence.map((step) => step.at + step.duration));
}

/** Under reduced motion a fade takes this long (spec: Reduced motion). */
const REDUCED_FADE = { duration: 150 } as const;

/** When the camera starts to move, in both directions. */
const CAMERA_AT = 150;
/** How long the camera eases between the two framings, in both directions. */
const CAMERA_MS = 1100;

/**
 * The target names `canvas-transition.ts` acts on:
 * - `hero-exit`: the hero leaves in reverse order (06's `HERO_EXIT`).
 * - `camera`: the camera eases to the other framing through `useMapCamera()`.
 * - `veil`: the map veil fades in or out (`useVeil()`).
 * - `controls`: the planner's controls and the Stormline mark enter or leave.
 * - `editor`: the Trip editor opens in Describe (it scales in from 0.97 by its own class;
 *   on a phone its sheet rises on `--ease-drawer`).
 * - `focus`: the Describe command bar takes focus.
 * - `hero-enter`: the landing shows again and the hero replays its first-load entrance.
 */
export type CanvasTarget =
  | "hero-exit"
  | "camera"
  | "veil"
  | "controls"
  | "editor"
  | "focus"
  | "hero-enter";

/** A canvas sequence: 00a sequence data whose steps name canvas targets. */
export type CanvasSequence = readonly (SequenceStep & { target: CanvasTarget })[];

/** Plan a Trip: the hero leaves, the map settles behind the editor, and the editor opens. */
export const PLAN_A_TRIP = [
  { target: "hero-exit", at: 0, duration: lengthOf(HERO_EXIT), ease: "out" },
  { target: "camera", at: CAMERA_AT, duration: CAMERA_MS, ease: "inOut" },
  { target: "veil", at: CAMERA_AT, duration: 250, ease: "out", reduced: REDUCED_FADE },
  { target: "controls", at: 920, duration: 250, ease: "out", reduced: REDUCED_FADE },
  { target: "editor", at: 920, duration: 250, ease: "out", reduced: REDUCED_FADE },
  { target: "focus", at: 1170, duration: 0, ease: "out" },
] as const satisfies CanvasSequence;

/**
 * The return to the landing, Plan a Trip reversed: the editor or cards leave in 150 ms as
 * the veil fades out, the camera eases back over 1.1 s, and the hero enters again.
 */
export const RETURN_TO_LANDING = [
  { target: "controls", at: 0, duration: 150, ease: "out", reduced: REDUCED_FADE },
  { target: "veil", at: 0, duration: 150, ease: "out", reduced: REDUCED_FADE },
  { target: "camera", at: CAMERA_AT, duration: CAMERA_MS, ease: "inOut" },
  {
    target: "hero-enter",
    at: CAMERA_AT + CAMERA_MS,
    duration: lengthOf(HERO_ENTER),
    ease: "out",
    reduced: REDUCED_FADE,
  },
] as const satisfies CanvasSequence;
