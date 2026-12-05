import { useEffect, useRef } from "react";

import type { PlanRequest } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { boundsOf } from "@/shared/map/bounds";
import { useMapCamera, type MapCamera } from "@/shared/map/map-camera";
import { EASES } from "@/shared/motion/easing";
import { createSequenceController, type StepFrame } from "@/shared/motion/sequence";
import { useVeil } from "@/shared/motion/veil";
import { fadeAmbient } from "@/features/ambient-trucks/ambient-control";
import {
  ENTER_WAITING,
  ENTER_WAITING_DEMO,
  WAITING_MINIMUM_MS,
  type WaitingSequence,
} from "@/features/planning-status/waiting-sequences";
import { revealFrameOf, sameRevealFrame } from "@/features/reveal/reveal-plan";
import { REVEAL, REVEAL_MINIMUM_MS } from "@/features/reveal/reveal-sequences";
import { useRevealStore, type WaitingKind } from "@/features/reveal/reveal-store";
import { usePlanStatus, useSubmittedPlan } from "@/features/trip-form/plan-status";

/** How long the micro-trips take to come back beside the finished Trip plan. */
const AMBIENT_RETURN_MS = 400;

type Effects = {
  camera: MapCamera;
  veil: ReturnType<typeof useVeil>;
  reducedMotion: boolean;
};

/**
 * Calls `start` once for each step of a sequence as the step begins (its progress leaves 0,
 * or it has no length and its moment arrived).
 */
function onStepStart(start: (step: StepFrame) => void): (frame: readonly StepFrame[]) => void {
  const started = new Set<number>();
  return (frame) => {
    for (const step of frame) {
      if (started.has(step.index) || step.progress <= 0) continue;
      started.add(step.index);
      start(step);
    }
  };
}

/**
 * Entering Waiting (spec: both tables): the veil, micro-trips and pockets fade out and the
 * camera fits both endpoints. The editor's exit, the chooser's exit, the pins and the card
 * are each component's own motion, timed from the same sequence data.
 */
function playEnterWaiting({
  kind,
  request,
  effects,
}: {
  kind: WaitingKind;
  request: PlanRequest;
  effects: Effects;
}) {
  const sequence: WaitingSequence = kind === "demo" ? ENTER_WAITING_DEMO : ENTER_WAITING;
  const durationOf = (index: number) =>
    effects.reducedMotion ? 0 : (sequence[index]?.duration ?? 0);
  const controller = createSequenceController({
    sequence,
    reducedMotion: effects.reducedMotion,
    onFrame: onStepStart(({ index, target }) => {
      const step = sequence[index];
      if (!step) return;
      if (target === "ambient") {
        effects.veil.hide({ durationMs: durationOf(index) });
        fadeAmbient({ to: "hidden", durationMs: durationOf(index) });
      } else if (target === "camera") {
        const bounds = boundsOf([
          [request.origin.lon, request.origin.lat],
          [request.destination.lon, request.destination.lat],
        ]);
        if (bounds)
          void effects.camera.fitBounds(bounds, {
            padding: effects.camera.pads().idle,
            duration: durationOf(index),
            easing: EASES[step.ease].fn,
          });
      }
    }),
  });
  void controller.play();
  return controller;
}

/**
 * Drives the Trip plan's presentation (spec: Waiting card and Trip plan reveal) from the
 * planning status: every planning action and Retry shows the Waiting card; a Trip plan that
 * arrives waits out the card's minimum, then plays the reveal; a failure leaves the phase
 * idle for the failure card. A submission that was revealed before (Return to previous plan)
 * comes back at its final state and never replays the reveal. During the reveal a click on
 * the map or any key press finishes it at once.
 *
 * Call it once, inside MapShell (it moves the camera).
 */
export function useRevealController(): void {
  const { submitted } = useSubmittedPlan();
  const status = usePlanStatus();
  const reducedMotion = usePrefersReducedMotion();
  const camera = useMapCamera();
  const veil = useVeil();

  // Read inside the effects without restarting them: the camera handle changes with the map.
  const effects = useRef<Effects>({ camera, veil, reducedMotion });
  useEffect(() => {
    effects.current = { camera, veil, reducedMotion };
  });
  const revealed = useRef(new Set<number>());
  // The planning action now on screen: its submission and its Entering Waiting sequence.
  const episode = useRef<Episode | null>(null);

  const id = submitted?.id ?? null;
  const kind: WaitingKind = submitted?.demo ? "demo" : "plan";
  const request = submitted?.request ?? null;

  useEffect(() => {
    const store = useRevealStore.getState();
    const current = episode.current;
    // Nothing submitted (Reset, the landing) or a failure: nothing in flight on screen. A
    // Retry after a failure starts a new episode.
    if (id === null || !request || status === "failed") {
      current?.enter.stop();
      episode.current = null;
      store.reset();
      return;
    }
    if (status === "idle") return;
    // Return to previous plan: shown at its final state, never replayed.
    if (status === "planned" && current?.id !== id && revealed.current.has(id)) {
      current?.enter.stop();
      episode.current = null;
      store.finish();
      return;
    }

    let ep = current;
    if (!ep || ep.id !== id) {
      current?.enter.stop();
      ep = {
        id,
        enter: playEnterWaiting({ kind, request, effects: effects.current }),
        revealing: false,
      };
      episode.current = ep;
      store.wait(kind);
    }
    if (status !== "planned" || ep.revealing) return;

    // The Trip plan is here: the card's minimum (never shortening the real wait), then the reveal.
    const own = ep;
    own.revealing = true;
    const isCancelled = () => episode.current !== own;
    void (async () => {
      await own.enter.minimum(WAITING_MINIMUM_MS);
      if (isCancelled()) return;
      await runReveal({ isCancelled, reducedMotion: effects.current.reducedMotion });
      if (isCancelled()) return;
      revealed.current.add(own.id);
      episode.current = null;
      useRevealStore.getState().finish();
      fadeAmbient({ to: "shown", durationMs: AMBIENT_RETURN_MS });
    })();
  }, [id, kind, request, status]);

  // Leaving the page stops whatever is playing.
  useEffect(
    () => () => {
      episode.current?.enter.stop();
      episode.current = null;
    },
    [],
  );
}

type Episode = {
  id: number;
  enter: ReturnType<typeof playEnterWaiting>;
  /** Its Trip plan arrived and the reveal is under way. */
  revealing: boolean;
};

/**
 * The reveal itself: the map frames follow the reveal sequence and the surfaces-enter signal
 * fires on its step. It lasts at least 1.2 s, unless reduced motion asks otherwise; a click on
 * the map or a key press skips to the end at once.
 */
async function runReveal({
  isCancelled,
  reducedMotion,
}: {
  isCancelled: () => boolean;
  reducedMotion: boolean;
}): Promise<void> {
  const store = useRevealStore.getState();
  store.reveal();
  let last = store.frame;
  const controller = createSequenceController({
    sequence: REVEAL,
    reducedMotion,
    onFrame: (frame) => {
      if (isCancelled()) return;
      const next = revealFrameOf(frame);
      if (!sameRevealFrame(next, last)) {
        last = next;
        useRevealStore.getState().setFrame(next);
      }
      const surfaces = frame.find((step) => step.target === "surfaces");
      if (surfaces && surfaces.progress > 0 && !useRevealStore.getState().surfacesEntered)
        useRevealStore.getState().enterSurfaces();
    },
  });

  let skipped = false;
  let resolveSkip = () => {};
  const skip = new Promise<void>((resolve) => {
    resolveSkip = resolve;
  });
  const onInput = (event: Event) => {
    // Only a click on the map itself; the pointer on a card or control is not "the map".
    if (event.type === "pointerdown" && !isMapTarget(event.target)) return;
    skipped = true;
    controller.skipToEnd();
    resolveSkip();
  };
  window.addEventListener("pointerdown", onInput, true);
  window.addEventListener("keydown", onInput, true);
  try {
    const played = controller.play();
    const minimum = controller.minimum(REVEAL_MINIMUM_MS);
    await Promise.race([Promise.all([played, minimum]), skip]);
  } finally {
    window.removeEventListener("pointerdown", onInput, true);
    window.removeEventListener("keydown", onInput, true);
    if (isCancelled() && !skipped) controller.stop();
  }
}

/** The pointer went down on the map canvas (or a deck.gl layer drawn over it). */
function isMapTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(".maplibregl-canvas-container") !== null;
}
