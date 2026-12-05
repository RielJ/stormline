import type { PlaybackPhase } from "@/features/playback/playback-store";
import type { PlanStatus } from "@/features/trip-form/plan-status";
import { EASES } from "@/shared/motion/easing";

/**
 * The ambient layer's motion data: every duration and ease the micro-trips and weather
 * pockets use, in one place (spec: Shared motion rules). Ranges are [min, max).
 */
export const AMBIENT_TIMING = {
  /** The whole layer, when the planner's state shows or hides it. Exits are faster. */
  layer: {
    in: { duration: 1500, reduced: 200, ease: EASES.out },
    out: { duration: 400, reduced: 150, ease: EASES.out },
  },
  /** One micro-trip fades in, drives, then fades out (several seconds each way). */
  trip: { fadeMs: 3000, ease: EASES.out },
  /** Up to twelve while the landing or the Trip editor is idle. */
  idle: {
    max: 12,
    firstSpawnMs: [0, 1500],
    respawnMs: [600, 2000],
    driveMs: [8000, 12000],
    speedPx: [8, 14],
  },
  /** At most three beside a static Trip plan, respawning every 12 to 20 seconds. */
  static: {
    max: 3,
    firstSpawnMs: [1000, 8000],
    respawnMs: [12000, 20000],
    driveMs: [6000, 9000],
    speedPx: [6, 10],
  },
  /** A pocket drifts for one cycle, fading in at its start and out at its end. */
  pocket: { fadeMs: 5000, cycleS: [60, 90], ease: EASES.out },
} as const;

export type AmbientFade = {
  to: "shown" | "hidden";
  durationMs: number;
};

type Listener = (fade: AmbientFade) => void;

let current: AmbientFade = { to: "shown", durationMs: 0 };
const listeners = new Set<Listener>();

/**
 * Fades the micro-trips and the weather pockets together, on top of the planner's own rule
 * (planning, playback and the static Trip plan). Tickets 06, 07, 09 and 12a call it for the
 * landing entrance, planning, Edit Trip, Cancel, the reveal and the return to the landing.
 * The ease is the layer's own (`EASES.out`); a fade starts from the current frame.
 */
export function fadeAmbient(fade: AmbientFade): void {
  current = { to: fade.to, durationMs: Math.max(0, fade.durationMs) };
  for (const listener of listeners) listener(current);
}

/** The last fade asked for (shown, at once, before anyone asks). */
export function currentAmbientFade(): AmbientFade {
  return current;
}

/** Calls `listener` on every later `fadeAmbient`; returns the unsubscribe. */
export function onAmbientFade(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * What the ambient layer shows:
 * - `idle`: up to twelve micro-trips and three to five weather pockets (no Trip plan shown, or
 *   the Trip editor is open).
 * - `static`: at most three micro-trips beside a static Trip plan, no pockets.
 * - `off`: nothing (planning, the reveal and playback).
 */
export type AmbientMode = "idle" | "static" | "off";

export function ambientMode({
  status,
  planShown,
  draftOpen,
  phase,
}: {
  status: PlanStatus;
  /** A Trip plan is on the map (a failed re-plan may keep the last one). */
  planShown: boolean;
  draftOpen: boolean;
  phase: PlaybackPhase;
}): AmbientMode {
  // An open editor hides the Trip plan, so the map is idle again.
  if (draftOpen) return "idle";
  if (phase !== "idle") return "off";
  switch (status) {
    case "planning":
      return "off";
    case "idle":
    case "failed":
    case "planned":
      return planShown ? "static" : "idle";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}
