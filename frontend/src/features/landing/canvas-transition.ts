import type { QueryClient } from "@tanstack/react-query";

import { EASES } from "@/shared/motion/easing";
import { createSequenceController, type SequenceController } from "@/shared/motion/sequence";
import type { MapCamera } from "@/shared/map/map-camera";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import { cancelTripEditor, openTripEditor } from "@/features/trip-editor/open-trip-editor";
import { resetTrip } from "@/features/trip-form/reset-trip";
import {
  DEFAULT_TRIP,
  committedTrip,
  tripOfRequest,
  useTripStore,
  type TripInputs,
} from "@/features/trip-form/trip-store";
import {
  PLAN_A_TRIP,
  RETURN_TO_LANDING,
  type CanvasSequence,
  type CanvasTarget,
} from "@/features/landing/canvas-sequences";
import { stepTiming } from "@/features/landing/landing-sequences";
import {
  LANDING_BOUNDS,
  PLANNER_BOUNDS,
  enterPlanner,
  hidePlannerControls,
  openDemoChooser,
  showLanding,
  showPlannerControls,
  startCanvasTransition,
  useLandingStore,
  type CanvasTransition,
  type PlannerStart,
} from "@/features/landing/landing-store";

/** Room around the planner's framing, so the coasts are not cut by the window edge. */
const PLANNER_PADDING_PX = 24;

/**
 * Plan a Trip (spec: Landing to planner transition): the hero leaves, the camera settles on
 * the contiguous United States behind the editor, the planner's controls enter, and the
 * Trip editor opens empty. A `describe` start puts the hero's text in the command bar and
 * interprets it; a `form` start focuses Origin. The same map stays.
 */
export function planATrip(start: PlannerStart): void {
  // A return to the landing that is still finishing gives way; a second press is ignored.
  if (useLandingStore.getState().transition?.kind === "to-planner") return;
  startCanvasTransition({ kind: "to-planner", start });
}

/** Two Trips with every input the same. */
function sameTrip(a: TripInputs, b: TripInputs): boolean {
  return JSON.stringify(committedTrip(a)) === JSON.stringify(committedTrip(b));
}

/**
 * The open editor's draft differs from what it opened with, or its command bar holds text:
 * leaving would lose them.
 */
export function hasUnsavedEdits(): boolean {
  const { open, prompt, prefill } = useEditorStore.getState();
  const trip = useTripStore.getState();
  if (!open || trip.draft === null) return false;
  if (prompt.trim() !== "") return true;
  const opened =
    prefill === "empty"
      ? DEFAULT_TRIP
      : trip.submitted
        ? tripOfRequest(trip.submitted.request)
        : committedTrip(trip);
  return !sameTrip(trip.draft, opened);
}

/**
 * Back to the landing (spec: Returning to the landing). It clears the committed Trip and
 * Trip plan as Reset does, without asking for an empty editor, which ends any demo session and
 * removes the Trip values from the URL. Then Plan a Trip plays in reverse; with `chooser`
 * the landing comes back with the Demo Trips chooser open (Choose another demo).
 * Recent trips are kept. Confirm unsaved edits first (`hasUnsavedEdits`).
 */
export function returnToLanding({
  queryClient,
  chooser = false,
}: {
  queryClient: QueryClient;
  chooser?: boolean;
}): void {
  if (useEditorStore.getState().open) cancelTripEditor();
  resetTrip({ queryClient });
  useTripStore.getState().clearRequestedMode();
  startCanvasTransition({ kind: "to-landing", chooser });
}

/** What the transitions drive outside the stores: the map camera and the veil. */
export type CanvasStage = {
  camera: MapCamera;
  veil: {
    show: (fade: { durationMs: number }) => void;
    hide: (fade: { durationMs: number }) => void;
  };
};

type StepStart = { target: CanvasTarget; durationMs: number; ease: keyof typeof EASES };

/** Starts one step of `transition`. */
function startStep({
  transition,
  step,
  stage,
}: {
  transition: CanvasTransition;
  step: StepStart;
  stage: CanvasStage;
}): void {
  const toPlanner = transition.kind === "to-planner";
  switch (step.target) {
    case "hero-exit":
      enterPlanner({ exit: "full" });
      return;
    case "camera":
      void stage.camera.fitBounds(toPlanner ? PLANNER_BOUNDS : LANDING_BOUNDS, {
        padding: toPlanner ? PLANNER_PADDING_PX : 0,
        duration: step.durationMs,
        easing: EASES[step.ease].fn,
      });
      return;
    case "veil":
      if (toPlanner) stage.veil.show({ durationMs: step.durationMs });
      else stage.veil.hide({ durationMs: step.durationMs });
      return;
    case "controls":
      if (toPlanner) showPlannerControls();
      else hidePlannerControls();
      return;
    case "editor": {
      // The `/` shortcut may have opened it already.
      if (useEditorStore.getState().open || transition.kind !== "to-planner") return;
      const { start } = transition;
      openTripEditor({ prefill: "empty", focus: start.kind === "form" ? "origin" : "prompt" });
      if (start.kind === "describe") useEditorStore.getState().requestInterpret(start.text);
      return;
    }
    case "focus": {
      const editor = useEditorStore.getState();
      // The `/` shortcut's Edit Trip keeps the Origin field.
      if (!editor.open || editor.prefill !== "empty" || transition.kind !== "to-planner") return;
      if (transition.start.kind === "form") editor.focus("origin");
      else editor.focusPrompt();
      return;
    }
    case "hero-enter":
      if (transition.kind === "to-landing" && transition.chooser) openDemoChooser();
      else showLanding();
      return;
    default: {
      const exhaustive: never = step.target;
      return exhaustive;
    }
  }
}

/** A key that types a character into the command bar. */
function isTypedCharacter(e: KeyboardEvent): boolean {
  return e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey;
}

/**
 * Plays `transition` with 00a's sequence controller: each step starts on the first frame
 * of its time slot, once. Typing before the editor has opened finishes Plan a Trip at once
 * and keeps the typed character in the command bar (input always wins).
 */
export function playCanvasTransition({
  transition,
  stage,
  reducedMotion,
}: {
  transition: CanvasTransition;
  stage: CanvasStage;
  reducedMotion: boolean;
}): { controller: SequenceController; done: Promise<void> } {
  const sequence: CanvasSequence =
    transition.kind === "to-planner" ? PLAN_A_TRIP : RETURN_TO_LANDING;
  const started = new Set<number>();
  const controller = createSequenceController({
    sequence,
    reducedMotion,
    onFrame: (frames) => {
      for (const { index, progress } of frames) {
        const step = sequence[index];
        if (!step || started.has(index)) continue;
        const timing = stepTiming(step, reducedMotion);
        if (progress <= 0 && timing.delayMs > 0) continue;
        started.add(index);
        startStep({
          transition,
          step: { target: step.target, durationMs: timing.durationMs, ease: step.ease },
          stage,
        });
      }
    },
  });

  const onKey = (e: KeyboardEvent) => {
    if (!isTypedCharacter(e) || useEditorStore.getState().open) return;
    e.preventDefault();
    e.stopPropagation();
    controller.skipToEnd();
    // Only an empty command bar takes the key: a description is already being interpreted,
    // and a form start has Origin focused.
    if (transition.kind !== "to-planner" || transition.start.kind !== "describe") return;
    if (transition.start.text.trim() !== "") return;
    const editor = useEditorStore.getState();
    editor.setPrompt(editor.prompt + e.key);
  };
  if (transition.kind === "to-planner") window.addEventListener("keydown", onKey, true);
  const done = controller.play().finally(() => {
    window.removeEventListener("keydown", onKey, true);
  });
  return { controller, done };
}
