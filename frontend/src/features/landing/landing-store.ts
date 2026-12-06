import { create } from "zustand";

import type { Bounds } from "@/shared/map/bounds";
import { readTripLink } from "@/features/trip-form/url-trip";
import type { HeroExit } from "@/features/landing/landing-sequences";

/**
 * How Plan a Trip opens the editor: with the hero's description in the command bar (it is
 * interpreted at once unless empty), or on the form ("Fill in the form instead").
 */
export type PlannerStart = { kind: "describe"; text: string } | { kind: "form" };

/**
 * One run of a canvas sequence (`canvas-transition.ts`): Plan a Trip, or the return to the
 * landing, which opens the Demo Trips chooser when `chooser` is set (Choose another demo).
 */
export type CanvasTransition =
  | { kind: "to-planner"; id: number; start: PlannerStart }
  | { kind: "to-landing"; id: number; chooser: boolean };

type LandingState = {
  /** The user is in the planner; the landing is not shown. */
  entered: boolean;
  /**
   * The planner's controls show: its cards, dock and the Stormline mark. False on the landing
   * and while a canvas sequence has not yet brought them in (or has already taken them out).
   */
  controls: boolean;
  /** The Demo Trips chooser is open. */
  chooserOpen: boolean;
  /** How the hero leaves when `entered` turns true. */
  exit: HeroExit;
  /** The canvas sequence that is playing, or null. */
  transition: CanvasTransition | null;
};

/**
 * The landing shows on a page whose URL holds no Trip values. Any Trip value, a complete
 * link or not, skips it (spec: Landing).
 */
export function landingAtLoad(search: string): boolean {
  return readTripLink(search).kind === "none";
}

function initialState(): LandingState {
  const search = typeof window === "undefined" ? "" : window.location.search;
  const landing = landingAtLoad(search);
  return {
    entered: !landing,
    controls: !landing,
    chooserOpen: false,
    exit: "cut",
    transition: null,
  };
}

export const useLandingStore = create<LandingState>()(() => initialState());

/** True while the landing shows its hero. */
export function useLandingShown(): boolean {
  return useLandingStore((s) => !s.entered);
}

/** True while the planner's cards, dock and Stormline mark show. */
export function usePlannerControls(): boolean {
  return useLandingStore((s) => s.entered && s.controls);
}

/**
 * Leaves the landing for the planner. The hero leaves by `exit`: a hard cut by default,
 * `demo` for Run demo's short exit, `full` for Plan a Trip's reverse-order exit. The
 * chooser closes with it. The planner's controls come in at once, except after a `full`
 * exit, where the Plan a Trip sequence brings them in (`showPlannerControls`).
 */
export function enterPlanner({ exit = "cut" }: { exit?: HeroExit } = {}): void {
  useLandingStore.setState((s) => ({
    entered: true,
    chooserOpen: false,
    exit,
    controls: exit === "full" ? s.controls : true,
  }));
}

/** Shows the landing again, chooser closed (the Stormline mark). */
export function showLanding(): void {
  useLandingStore.setState({ entered: false, chooserOpen: false, controls: false });
}

/**
 * Shows the landing with the Demo Trips chooser open; focus goes to its first preset
 * (Choose another demo).
 */
export function openDemoChooser(): void {
  useLandingStore.setState({ entered: false, chooserOpen: true, controls: false });
}

/** Closes the Demo Trips chooser; focus returns to the Demo Trips button. */
export function closeDemoChooser(): void {
  useLandingStore.setState({ chooserOpen: false });
}

/** The planner's controls enter (Plan a Trip, after the camera has started). */
export function showPlannerControls(): void {
  useLandingStore.setState({ controls: true });
}

/** The planner's controls leave (the first step of the return to the landing). */
export function hidePlannerControls(): void {
  useLandingStore.setState({ controls: false });
}

let lastTransitionId = 0;

/** Starts a canvas sequence; the landing plays it (`useCanvasTransitions`). */
export function startCanvasTransition(
  transition:
    | { kind: "to-planner"; start: PlannerStart }
    | { kind: "to-landing"; chooser: boolean },
): void {
  lastTransitionId += 1;
  useLandingStore.setState({ transition: { ...transition, id: lastTransitionId } });
}

/** The sequence `id` has played to its end. */
export function endCanvasTransition(id: number): void {
  if (useLandingStore.getState().transition?.id === id) {
    useLandingStore.setState({ transition: null });
  }
}

/** The landing's framing: North America, from the Pacific coast to the Atlantic. */
export const LANDING_BOUNDS: Bounds = [
  [-128, 22],
  [-64, 52],
];

/**
 * The planner's framing: the contiguous United States, centered behind the editor and a
 * little closer than the landing's.
 */
export const PLANNER_BOUNDS: Bounds = [
  [-125, 24],
  [-66, 50],
];
