import type { SequenceStep } from "@/shared/motion/sequence";
import { MAX_ROUTES, routeTarget } from "@/features/reveal/reveal-plan";

/**
 * The Trip plan reveal (spec: Reveal), as data for the sequence controller in
 * `shared/motion/sequence.ts`. Every duration of the reveal lives here; the controller in
 * `reveal-controller.ts` maps each target to what it starts, and the map layers read the
 * resulting `RevealFrame`. Under reduced motion the reveal does not play: the Trip plan
 * cross-fades in at its final state.
 *
 * Targets:
 * - `card-exit`: the Waiting card leaves.
 * - `camera`: the camera fits every Route (MapShell's `fitTo`, which a user pan stops).
 * - `route-0` … `route-2`: each Route draws from origin to destination, in letter order.
 * - `checkpoints`: Checkpoints appear in drive order as Unknown markers.
 * - `risk`: known Checkpoints cross-fade to their Risk colours.
 * - `leading`: the leading Route turns blue and thickens; alternatives settle.
 * - `settle`: ordinary Checkpoints on every Route fade out together, leaving the selected
 *   Route's key nodes (spec: Map presentation, "hidden at first").
 * - `surfaces`: the surfaces-enter signal at its `at`; its length covers the staggered
 *   entrances, so the reveal is done once every surface has entered.
 */

/** Each Route starts drawing this long after the previous letter. */
const ROUTE_STAGGER_MS = 100;
/** One Route's draw, origin to destination. */
const ROUTE_DRAW_MS = 500;
/** The first Route starts drawing as the Waiting card has left. */
const ROUTES_AT = 150;

/** The result surfaces' entrance: each slides 24 px from its own edge with a fade. */
export const SURFACE_ENTER = {
  at: 1050,
  duration: 420,
  staggerMs: 90,
  distancePx: 24,
  ease: "out",
  /** Reduced motion: a short opacity cross-fade, all at once. */
  reduced: { duration: 150 },
} as const;

/** The surfaces that enter in order: demo banner, Trip card, right card, timeline dock. */
export const SURFACE_COUNT = 4;

const SURFACES_MS = SURFACE_ENTER.duration + SURFACE_ENTER.staggerMs * (SURFACE_COUNT - 1);

/** Checkpoints appear in drive order as Unknown markers (spec: Reveal, 450 to 950 ms). */
const CHECKPOINTS_STEP = { target: "checkpoints", at: 450, duration: 500, ease: "out" } as const;

/** One Checkpoint fades and scales from 0.9 to 1 over this much of the Checkpoints step (ms). */
const CHECKPOINT_APPEAR_MS = 150;

/** One Checkpoint's appear as a share of the Checkpoints step, for `staggeredProgress`. */
export const CHECKPOINT_APPEAR_SPAN = CHECKPOINT_APPEAR_MS / CHECKPOINTS_STEP.duration;

export const REVEAL = [
  { target: "card-exit", at: 0, duration: 150, ease: "out" },
  { target: "camera", at: 0, duration: 1000, ease: "inOut" },
  ...Array.from({ length: MAX_ROUTES }, (_, i) => ({
    target: routeTarget(i),
    at: ROUTES_AT + i * ROUTE_STAGGER_MS,
    duration: ROUTE_DRAW_MS,
    ease: "inOut" as const,
  })),
  CHECKPOINTS_STEP,
  { target: "risk", at: 850, duration: 300, ease: "out" },
  { target: "leading", at: 1000, duration: 200, ease: "out" },
  { target: "surfaces", at: SURFACE_ENTER.at, duration: SURFACES_MS, ease: "out" },
  { target: "settle", at: 1150, duration: 150, ease: "out" },
] as const satisfies readonly SequenceStep[];

/** The reveal is never shorter than this, unless reduced motion asks otherwise. */
export const REVEAL_MINIMUM_MS = 1200;

/** A Checkpoint appears at this share of its full radius and grows to 1. */
export const CHECKPOINT_START_SCALE = 0.9;

/** The Heatmap fades to its default opacity once the surfaces have entered. */
export const HEATMAP_FADE = {
  at: 0,
  duration: 600,
  ease: "out",
  reduced: { duration: 150 },
} as const satisfies Omit<SequenceStep, "target">;
