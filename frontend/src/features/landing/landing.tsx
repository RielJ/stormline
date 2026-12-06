import { AnimatePresence } from "motion/react";
import { useEffect, useRef } from "react";

import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { useMapCamera } from "@/shared/map/map-camera";
import { useVeil } from "@/shared/motion/veil";
import { fadeAmbient } from "@/features/ambient-trucks/ambient-control";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import { Hero } from "@/features/landing/hero";
import { playCanvasTransition } from "@/features/landing/canvas-transition";
import { AMBIENT_ENTER, stepOf, stepTiming } from "@/features/landing/landing-sequences";
import {
  LANDING_BOUNDS,
  endCanvasTransition,
  enterPlanner,
  useLandingShown,
  useLandingStore,
} from "@/features/landing/landing-store";

/**
 * Frames North America when the landing shows on a loaded map. The return to the landing
 * eases the camera there itself, so a canvas sequence that is playing is left alone.
 */
function useLandingFraming(shown: boolean): void {
  const camera = useMapCamera();
  useEffect(() => {
    if (!shown || useLandingStore.getState().transition !== null) return;
    // The camera is replaced when the map loads, so the first load frames it too.
    void camera.fitBounds(LANDING_BOUNDS, { duration: 0, padding: 0 });
  }, [shown, camera]);
}

/**
 * Plays the canvas sequence the store asks for (Plan a Trip, the return to the landing)
 * on this map's camera and veil. A run cut short (unmounted, or replaced by another
 * sequence) freezes where it is and is not marked as ended.
 */
function useCanvasTransitions(): void {
  const transition = useLandingStore((s) => s.transition);
  const camera = useMapCamera();
  const { show, hide } = useVeil();
  const reduced = usePrefersReducedMotion();
  // The camera is replaced when the map loads or the Trip plan changes; a run uses the latest.
  const stage = useRef({ camera, reduced });
  useEffect(() => {
    stage.current = { camera, reduced };
  }, [camera, reduced]);

  useEffect(() => {
    if (transition === null) return;
    let live = true;
    const { controller, done } = playCanvasTransition({
      transition,
      stage: {
        get camera() {
          return stage.current.camera;
        },
        veil: { show, hide },
      },
      reducedMotion: stage.current.reduced,
    });
    void done.then(() => {
      if (live) endCanvasTransition(transition.id);
    });
    return () => {
      live = false;
      controller.stop();
    };
  }, [transition, show, hide]);
}

/** An editor opened another way (the `/` shortcut) leaves the landing too. */
function useEnterOnEditorOpen(shown: boolean): void {
  const editorOpen = useEditorStore((s) => s.open);
  useEffect(() => {
    if (shown && editorOpen) enterPlanner();
  }, [shown, editorOpen]);
}

/**
 * On the landing's first load the micro-trips and weather pockets fade in after the hero
 * starts (`AMBIENT_ENTER`), through 08's fade control. Leaving the landing early does not
 * cancel it: the planner shows them too.
 */
function useAmbientEntrance(): void {
  const reduced = usePrefersReducedMotion();
  const played = useRef(false);
  useEffect(() => {
    if (played.current || useLandingStore.getState().entered) return;
    played.current = true;
    const { delayMs, durationMs } = stepTiming(stepOf(AMBIENT_ENTER, "ambient"), reduced);
    fadeAmbient({ to: "hidden", durationMs: 0 });
    const timer = window.setTimeout(() => fadeAmbient({ to: "shown", durationMs }), delayMs);
    // Cut short (unmounted, or the motion preference changed): show them at once.
    return () => {
      window.clearTimeout(timer);
      fadeAmbient({ to: "shown", durationMs: 0 });
    };
  }, [reduced]);
}

/**
 * The sparse landing at `/` (spec: Landing): a glass hero card at the lower left over the
 * real map, with a Describe input (Plan), "Fill in the form instead" and the Demo Trips
 * chooser. It shows when the URL holds no Trip values
 * until the user enters the planner; the planner's controls stay hidden meanwhile
 * (`usePlannerControls` in the page). It makes no request. It also plays the canvas
 * sequences between the landing and the planner on the one map (`canvas-transition.ts`).
 */
export function Landing() {
  const shown = useLandingShown();
  const exit = useLandingStore((s) => s.exit);
  useLandingFraming(shown);
  useCanvasTransitions();
  useEnterOnEditorOpen(shown);
  useAmbientEntrance();
  return <AnimatePresence custom={exit}>{shown ? <Hero key="hero" /> : null}</AnimatePresence>;
}
