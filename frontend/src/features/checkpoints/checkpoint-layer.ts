import type { Layer, PickingInfo } from "@deck.gl/core";
import { ScatterplotLayer } from "@deck.gl/layers";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { createStore, useStore } from "zustand";

import type { Checkpoint, PlanResponse } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { createSequenceController, type SequenceController } from "@/shared/motion/sequence";
import { selectCheckpoint, useCheckpointView } from "@/features/checkpoints/select-checkpoint";
import { useHoveredCheckpoint } from "@/features/checkpoints/hovered-checkpoint";
import { usePickStore } from "@/features/map-pick/pick-store";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { riskStyle } from "@/features/risk/risk-style";
import { checkpointAppear, checkpointShare, riskShare } from "@/features/reveal/reveal-plan";
import { CHECKPOINT_APPEAR_SPAN, CHECKPOINT_START_SCALE } from "@/features/reveal/reveal-sequences";
import {
  fadeRgba,
  mixNumber,
  mixRgba,
  staggeredProgress,
  type Rgba,
} from "@/features/routes/accessor-tween";
import { DOT_FADE_SPAN, DOTS_HIDE, DOTS_SHOW } from "@/features/routes/route-map-motion";
import { useRevealStore } from "@/features/reveal/reveal-store";
import { viewedRoute } from "@/features/routes/route-focus";
import { routeFocusStore } from "@/features/routes/use-route-focus";

type CheckpointDatum = {
  checkpoint: Checkpoint;
  routeId: string;
  /** The Route's rank in the plan (0 is Route A); the tooltip names the Route by it. */
  routeIndex: number;
  index: number;
  /** Where along its Route it sits, 0 at the origin to 1 at the destination (reveal order). */
  at: number;
};

const OUTLINE: Rgba = [255, 255, 255, 230];
const RADIUS_PX = 4;
/** The open card's Checkpoint stands out as its marker. */
const OPEN_RADIUS_PX = 7;
const OPEN_OUTLINE_PX = 2.5;

const NO_LAYERS: Layer[] = [];
const UNKNOWN_COLOR: Rgba = riskStyle({ risk_level: "unknown" }).color;

/**
 * The Show all Checkpoints fade: `show` is the show step's progress (dots start in order along
 * the Route, each over `span` of it), `hide` the hide step's (every dot together).
 */
type DotFade = { show: number; hide: number; span: number };

const dotFade = createStore<DotFade>(() => ({ show: 0, hide: 0, span: 1 }));

/** How far one shown dot has faded in, from its place along the Route (0 origin, 1 end). Pure. */
export function dotLevel({ fade, at }: { fade: DotFade; at: number }): number {
  return staggeredProgress({ progress: fade.show, share: at, span: fade.span }) * (1 - fade.hide);
}

/**
 * Plays the Show all Checkpoints fade from 00a's sequence controller when the chip's state
 * flips (spec: Completed Trip plan motion): dots fade in from the origin outward, and fade out
 * together. Reduced motion fades them together both ways. A new Trip plan starts hidden.
 */
function useDotFade(planId: string | undefined, shown: boolean): DotFade {
  const reduced = usePrefersReducedMotion();
  const last = useRef<{ planId: string | undefined; shown: boolean }>({
    planId: undefined,
    shown: false,
  });
  const controller = useRef<SequenceController | null>(null);
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = { planId, shown };
    if (prev.planId === planId && prev.shown === shown) return;
    controller.current?.stop();
    controller.current = null;
    if (prev.planId !== planId && !shown) {
      dotFade.setState({ show: 0, hide: 0, span: 1 });
      return;
    }
    const progress = (frame: readonly { progress: number }[]) => frame[0]?.progress ?? 1;
    const run = shown
      ? createSequenceController({
          sequence: DOTS_SHOW,
          reducedMotion: reduced,
          onFrame: (frame) => dotFade.setState({ show: progress(frame) }),
        })
      : createSequenceController({
          sequence: DOTS_HIDE,
          reducedMotion: reduced,
          onFrame: (frame) => dotFade.setState({ hide: progress(frame) }),
        });
    if (shown) dotFade.setState({ show: 0, hide: 0, span: reduced ? 1 : DOT_FADE_SPAN });
    else dotFade.setState({ hide: 0 });
    controller.current = run;
    void run.play();
  }, [planId, shown, reduced]);
  useLayoutEffect(() => () => controller.current?.stop(), []);
  return useStore(dotFade);
}

/**
 * One ScatterplotLayer with every Route's Checkpoints, coloured with `riskStyle`; Unknown is
 * always the Unknown colour, never Low.
 *
 * After the reveal ordinary Checkpoints are hidden (spec: Map presentation): the reveal's
 * `settle` step fades every dot out together. The selected Route's dots come back while the
 * Show all Checkpoints chip is on and they stand apart on screen (fading in from the origin
 * outward, `useDotFade`), and the open card's Checkpoint always shows, larger, as the card's
 * marker. A hidden dot has no radius, so it is never picked.
 *
 * During the reveal (spec: Reveal) the Checkpoints appear in drive order as Unknown markers,
 * each fading and scaling from 0.9 to 1, then known ones cross-fade to their Risk colours. The
 * data is built once per Trip plan. The reveal controller's frame drives the accessors
 * (`accessor-tween.ts`) through `updateTriggers`; no deck.gl `transitions`.
 */
export function useCheckpointLayers(plan: PlanResponse | undefined): Layer[] {
  // A new plan moves or removes the hovered Checkpoint; drop its tooltip.
  useEffect(() => {
    useHoveredCheckpoint.getState().setHovered(null);
  }, [plan]);
  const checkpoints = useRevealStore((s) => s.frame.checkpoints);
  const risk = useRevealStore((s) => s.frame.risk);
  const settle = useRevealStore((s) => s.frame.settle);
  const selectedId = useStore(routeFocusStore, (s) => s.selectedId);
  const viewedId = useMemo(
    () => (plan ? viewedRoute(plan, selectedId).route.id : null),
    [plan, selectedId],
  );
  const showAll = useCheckpointView((s) => s.showAll && s.distinct);
  const fade = useDotFade(plan?.plan_id, showAll);
  const openRouteId = useCheckpointView((s) => s.open?.routeId ?? null);
  const openIndex = useCheckpointView((s) => s.open?.index ?? -1);

  // Routes come best first; draw it last so its Checkpoints sit on top.
  const data = useMemo<CheckpointDatum[]>(
    () =>
      plan?.routes
        .map((route, routeIndex) => ({ route, routeIndex }))
        .toReversed()
        .flatMap(({ route, routeIndex }) =>
          route.checkpoints.map((checkpoint, index) => ({
            checkpoint,
            routeId: route.id,
            routeIndex,
            index,
            at: checkpointShare(route, checkpoint),
          })),
        ) ?? [],
    [plan],
  );

  return useMemo(() => {
    if (!plan) return NO_LAYERS;
    const { setHovered } = useHoveredCheckpoint.getState();
    const timeZone = plan.timezone;
    const frame = { checkpoints, risk };
    const isOpen = (d: CheckpointDatum) => d.routeId === openRouteId && d.index === openIndex;
    // The reveal places each dot, then `settle` hides them; the chip and the card bring back
    // the ones they show.
    const placedBy = (d: CheckpointDatum) =>
      checkpointAppear({ at: d.at, frame, span: CHECKPOINT_APPEAR_SPAN }) * (1 - settle);
    const shownBy = (d: CheckpointDatum) =>
      d.routeId === viewedId ? dotLevel({ fade, at: d.at }) : 0;
    const appear = (d: CheckpointDatum) => (isOpen(d) ? 1 : Math.max(placedBy(d), shownBy(d)));
    // The reveal scales a dot as it places it; the chip only fades it.
    const radiusOf = (d: CheckpointDatum) => {
      if (isOpen(d)) return OPEN_RADIUS_PX;
      const placed = placedBy(d);
      const shown = shownBy(d);
      if (placed <= 0 && shown <= 0) return 0;
      if (shown >= placed) return RADIUS_PX;
      return RADIUS_PX * mixNumber({ from: CHECKPOINT_START_SCALE, to: 1, t: placed });
    };
    // A dot can be hovered once the reveal has placed them all, and only while it shows.
    const placed = checkpoints >= 1;
    return [
      new ScatterplotLayer<CheckpointDatum>({
        id: "checkpoints",
        data,
        getPosition: (d) => d.checkpoint.position,
        getFillColor: (d) => {
          const level = d.checkpoint.risk_level;
          const color = mixRgba({
            from: UNKNOWN_COLOR,
            to: riskStyle({ risk_level: level }).color,
            t: riskShare(level, frame),
          });
          return fadeRgba({ color, t: appear(d) });
        },
        getLineColor: (d) => fadeRgba({ color: OUTLINE, t: appear(d) }),
        getRadius: radiusOf,
        radiusUnits: "pixels",
        stroked: true,
        lineWidthUnits: "pixels",
        getLineWidth: (d) => (isOpen(d) ? OPEN_OUTLINE_PX : 1.5),
        pickable: placed,
        autoHighlight: placed,
        updateTriggers: {
          getFillColor: [checkpoints, risk, settle, fade, viewedId, openRouteId, openIndex],
          getLineColor: [checkpoints, settle, fade, viewedId, openRouteId, openIndex],
          getRadius: [checkpoints, settle, fade, viewedId, openRouteId, openIndex],
          getLineWidth: [openRouteId, openIndex],
        },
        onHover: ({ object, x, y }: PickingInfo<CheckpointDatum>) => {
          setHovered(object ? { ...object, timeZone, x, y } : null);
        },
        // A click opens the anchored Checkpoint card, but not during a playback (v6 checkpointClick)
        // nor while "Choose on map" is picking a place.
        onClick: ({ object }: PickingInfo<CheckpointDatum>) => {
          if (!object || usePlaybackStore.getState().phase !== "idle") return;
          if (usePickStore.getState().field) return;
          setHovered(null);
          selectCheckpoint({ routeId: object.routeId, index: object.index });
        },
      }),
    ];
  }, [plan, data, checkpoints, risk, settle, fade, viewedId, openRouteId, openIndex]);
}
