import { create } from "zustand";

import { FINAL_FRAME, START_FRAME, type RevealFrame } from "@/features/reveal/reveal-plan";

/**
 * Where the Trip plan's presentation stands (spec: Waiting card and Trip plan reveal):
 * - `idle`: no planning action is in flight or revealing: an empty planner, a failure, or
 *   the landing.
 * - `waiting`: the Waiting card shows; nothing of a Trip plan is on screen.
 * - `revealing`: the Trip plan draws on the map; the result surfaces enter at the
 *   surfaces-enter signal.
 * - `done`: the Trip plan is fully on screen.
 */
export type RevealPhase = "idle" | "waiting" | "revealing" | "done";

/** What started the wait: a planning action from the editor or a card, or Run demo. */
export type WaitingKind = "plan" | "demo";

type RevealState = {
  phase: RevealPhase;
  /** The current (or last) wait's kind: Run demo drops both endpoint pins. */
  waitingKind: WaitingKind;
  /** When the current wait began (`performance.now()`), for the elapsed time and minimum. */
  waitStartedAt: number;
  /** The surfaces-enter signal has fired: result surfaces may show (spec: Reveal). */
  surfacesEntered: boolean;
  /** The map's reveal frame. Only the map layers read it, never the page. */
  frame: RevealFrame;
};

type RevealActions = {
  /** A planning action started (or a Retry): the Waiting card shows, results hide. */
  wait: (kind: WaitingKind) => void;
  /** The Trip plan arrived and the Waiting card's minimum passed: the map reveal runs. */
  reveal: () => void;
  /** The reveal's frame on the map. */
  setFrame: (frame: RevealFrame) => void;
  /** The surfaces-enter signal. */
  enterSurfaces: () => void;
  /** Everything is on screen; also an explicit recovery, which never replays the reveal. */
  finish: () => void;
  /** Back to nothing in flight (failure, Reset, the landing). */
  reset: () => void;
};

const IDLE: RevealState = {
  phase: "idle",
  waitingKind: "plan",
  waitStartedAt: 0,
  surfacesEntered: false,
  frame: START_FRAME,
};

export const useRevealStore = create<RevealState & RevealActions>()((set) => ({
  ...IDLE,
  wait: (kind) =>
    set({
      phase: "waiting",
      waitingKind: kind,
      waitStartedAt: performance.now(),
      surfacesEntered: false,
      frame: START_FRAME,
    }),
  reveal: () => set({ phase: "revealing", surfacesEntered: false, frame: START_FRAME }),
  setFrame: (frame) => set({ frame }),
  enterSurfaces: () => set({ surfacesEntered: true }),
  finish: () => set({ phase: "done", surfacesEntered: true, frame: FINAL_FRAME }),
  reset: () => set(IDLE),
}));

export function useRevealPhase(): RevealPhase {
  return useRevealStore((s) => s.phase);
}

/**
 * Result surfaces show: outside a planning action (an empty planner or a failure), once the
 * surfaces-enter signal fired, and once the reveal is done.
 */
export function useSurfacesShown(): boolean {
  return useRevealStore((s) => s.phase === "idle" || s.phase === "done" || s.surfacesEntered);
}

/**
 * Where the result surfaces stand in a planning action, for page-level styles that must
 * follow them (the map credits and zoom buttons sit above the dock):
 * - `hidden`: waiting, or revealing before the surfaces-enter signal; no dock is drawn.
 * - `entered`: the surfaces have entered (or are entering), until the next planning action.
 * - `undefined`: no planning action (an empty planner, a failure, the landing).
 */
export type SurfacesStage = "hidden" | "entered" | undefined;

export function useSurfacesStage(): SurfacesStage {
  return useRevealStore((s) => {
    if (s.phase === "idle") return undefined;
    if (s.phase === "done" || s.surfacesEntered) return "entered";
    return "hidden";
  });
}

/** The reveal has finished: the Stormline mark and Share Trip may show. */
export function useRevealDone(): boolean {
  return useRevealStore((s) => s.phase === "done");
}

/** A Trip plan may be drawn on the map (the reveal has started or finished). */
export function usePlanRevealed(): boolean {
  return useRevealStore((s) => s.phase === "revealing" || s.phase === "done");
}
