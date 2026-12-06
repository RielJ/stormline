import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import type { Layer } from "@deck.gl/core";

import { motion } from "motion/react";

import type { PlanResponse } from "@/shared/api/types";
import { EASES } from "@/shared/motion/easing";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { dockReachFor, type SheetSnap } from "@/shared/layout/layout-metrics";
import { MapShell } from "@/shared/map/map-shell";
import { PhoneSheet, type SheetDock } from "@/app/phone-sheet";
import {
  EDIT_BACK,
  EDIT_OUT,
  ENTER_ORDER,
  regionMotion,
  stepOf,
  timingOf,
  tripCardCollapseMotion,
  type HiddenBy,
  type RegionTarget,
} from "@/app/planned-layout-motion";
import {
  CheckpointMapOverlays,
  CheckpointOverlays,
} from "@/features/checkpoints/checkpoint-overlays";
import { useCheckpointLayers } from "@/features/checkpoints/checkpoint-layer";
import { useCheckpointView } from "@/features/checkpoints/select-checkpoint";
import { DemoBanner } from "@/features/demo-session/demo-banner";
import { ForecastPillSlot } from "@/features/forecast-source/forecast-pill-slot";
import { useHeatmapLayers } from "@/features/heatmap/heatmap-layer";
import { useHeatmapQuery } from "@/features/heatmap/use-heatmap-query";
import { usePlannerControls } from "@/features/landing/landing-store";
import { usePlaybackLayers } from "@/features/playback/playback-layers";
import { PlaybackMapOverlays, PlaybackOverlays } from "@/features/playback/playback-overlays";
import { usePlaybackStore, useResetPlaybackOn } from "@/features/playback/playback-store";
import { usePlaybackSession } from "@/features/playback/use-playback-session";
import { RouteDecisionSlot } from "@/features/recommendation/route-decision-slot";
import { useRestStopLayers } from "@/features/rest-stops/rest-stop-layer";
import { RestStopTooltip } from "@/features/rest-stops/rest-stop-tooltip";
import { RestStopMapOverlays } from "@/features/rest-stops/rest-stop-map-overlays";
import { useSurfacesShown } from "@/features/reveal/reveal-store";
import { RevealSurface } from "@/features/reveal/reveal-surface";
import { routeBounds } from "@/features/routes/route-bounds";
import { useRouteLayers } from "@/features/routes/route-layer";
import { RouteMapControls } from "@/features/routes/route-map-controls";
import { RouteMapOverlays } from "@/features/routes/route-overlays";
import { useDropRouteHoverOn } from "@/features/routes/use-route-focus";
import { DockSlot } from "@/features/timeline/dock-slot";
import { PlannedTripCard } from "@/features/trip-form/planned-trip-card";

/** Lets a pointer near a thin Route line under Checkpoint dots still pick it (ticket 18). */
const PICKING_RADIUS_PX = 8;

type PlannedLayoutProps = {
  /** The revealed Trip plan, if any. */
  plan: PlanResponse | undefined;
  /** The Trip plan whose Heatmap loads: it starts as soon as the plan response arrives. */
  heatmapPlanId: string | undefined;
  phone: boolean;
  /** The last planning action failed: its failure card stands alone. */
  failed: boolean;
  /** A Trip was submitted, so its plan is on its way (false: nothing planned yet). */
  waiting: boolean;
  /** Show the result cards (false while an editor draft hides them). */
  results: boolean;
  /** Origin and destination are set (or a plan is shown), so the Route timeline has a place. */
  showDock: boolean;
  /** What the dock takes off the bottom of the page; 0 without a dock. */
  dockReach: number;
  /** The page's own overlays inside `<Map>` (micro-trips, map picking). */
  pageMapOverlays: ReactNode;
  /** The page's own surfaces over the map, under the regions (reveal driver, editor, landing). */
  children: ReactNode;
  /** The page's planning stage over everything (the Waiting card or the failure card). */
  stage: ReactNode;
};

/**
 * The Planned layout (contract C3): the map with every feature's layers and overlays, and
 * the result regions over it. Each region is a slot module in the feature that fills it:
 * the Trip card on the left, the Route decision on the right, the map controls, the dock
 * along the bottom and the forecast source pill above it. On a phone the results share one
 * bottom sheet above a compact dock.
 */
export function PlannedLayout({
  plan,
  heatmapPlanId,
  phone,
  failed,
  waiting,
  results,
  showDock,
  dockReach,
  pageMapOverlays,
  children,
  stage,
}: PlannedLayoutProps) {
  // Only phase changes re-render here; the hour stays inside PlanMap. The dimmed map
  // credits read it (index.css).
  const cinema = usePlaybackStore((s) => (s.phase === "idle" ? undefined : s.mode));
  // While the Trip editor is open over a Trip plan, the plan stays drawn but hidden: its
  // regions slide out and its layers fade, so Cancel brings them back as they were, with
  // no reveal and no camera move. The page passes no plan while a draft is open.
  const editing = !results;
  const held = useHeldWhileEditing({ plan, heatmapPlanId, dockReach }, editing);
  return (
    <div
      className="contents"
      data-cinema={cinema}
      // For tests: the result surfaces and map layers show, or the Trip editor hides them.
      data-results={editing ? "hidden" : "shown"}
      // The dock keeps its height while it is hidden behind the editor.
      style={
        editing && held.plan
          ? ({ "--dock-reach": `${held.dockReach}px` } as CSSProperties)
          : undefined
      }
    >
      <PlanMap
        plan={held.plan}
        heatmapPlanId={held.heatmapPlanId}
        dockHeight={held.dockReach}
        editing={editing}
        pageOverlays={pageMapOverlays}
      >
        <RestStopTooltip />
        {children}
        <Regions
          plan={held.plan}
          phone={phone}
          failed={failed}
          waiting={waiting}
          results={results}
          showDock={showDock}
        />
        {stage}
      </PlanMap>
    </div>
  );
}

type RegionsProps = Pick<
  PlannedLayoutProps,
  "plan" | "phone" | "failed" | "waiting" | "results" | "showDock"
>;

type Held = {
  plan: PlanResponse | undefined;
  heatmapPlanId: string | undefined;
  dockReach: number;
};

/**
 * What the layout draws: the page's values, or while an editor draft is open, the last ones
 * from before it opened (the page passes no plan then). A draft over an empty planner
 * holds nothing.
 */
function useHeldWhileEditing(current: Held, editing: boolean): Held {
  const [held, setHeld] = useState(current);
  if (
    !editing &&
    (held.plan !== current.plan ||
      held.heatmapPlanId !== current.heatmapPlanId ||
      held.dockReach !== current.dockReach)
  ) {
    setHeld(current);
  }
  return editing ? held : current;
}

/**
 * Every result region over the map. PlannedLayout creates it, so the per-frame renders of
 * PlanMap pass it through unchanged.
 */
function Regions({ plan, phone, failed, waiting, results, showDock }: RegionsProps) {
  const cinema = usePlaybackStore((s) => s.phase !== "idle");
  useRestoreFocusAfterPlayback(cinema);
  // The landing shows nothing of the planner: no Trip card, right card or dock. They enter
  // with the Plan a Trip sequence and leave with the return to the landing.
  const landing = !usePlannerControls();
  const editing = !results;
  // A failure shows no right card. Behind the editor it stays only over a Trip plan, hidden.
  const showRight = (results || plan !== undefined) && !failed;
  const hiddenBy: HiddenBy | null = editing ? "edit" : cinema ? "playback" : null;
  // Phone: the sheet at peek (and any playback) keeps the compact one-lane dock under it;
  // a taller sheet shows every lane.
  const sheet = usePhoneSheetSnap(plan?.plan_id);
  const phoneLanes = cinema || sheet.snap === "peek" ? "selected" : "all";
  const sheetDock: SheetDock = !showDock
    ? "none"
    : plan && phoneLanes === "selected"
      ? "compact"
      : "full";

  return (
    <>
      {landing ? null : phone ? (
        <PhoneSheet
          plan={plan}
          showRight={showRight}
          hidden={hiddenBy !== null}
          dock={sheetDock}
          snap={sheet.snap}
          onSnap={sheet.setSnap}
        />
      ) : (
        <SideCards plan={plan} showRight={showRight} hiddenBy={hiddenBy} />
      )}
      {/* An open Checkpoint drawer or tooltip closes with the editor. */}
      <CheckpointOverlays plan={editing ? undefined : plan} />
      {plan ? (
        <PlannedControls
          plan={plan}
          phone={phone}
          phoneLanes={phone ? phoneLanes : undefined}
          editing={editing}
        />
      ) : showDock && !landing ? (
        <DockRegion phone={phone}>
          <DockSlot kind="empty" phone={phone} state={dockState(failed, waiting)} />
        </DockRegion>
      ) : null}
    </>
  );
}

/**
 * The sheet's height, as the user chose it, and as shown: a Checkpoint opened at peek shows
 * at half, so its detail can be read. A new Trip plan starts at peek again; with no plan the
 * sheet opens at half, so the Waiting or failure card can be read.
 */
function usePhoneSheetSnap(planId: string | undefined) {
  const initial: SheetSnap = planId === undefined ? "half" : "peek";
  const [chosen, setChosen] = useState<SheetSnap>(initial);
  const [forPlan, setForPlan] = useState(planId);
  if (forPlan !== planId) {
    setForPlan(planId);
    setChosen(initial);
  }
  const detail = useCheckpointView((s) => s.open !== null);
  const snap: SheetSnap = detail && chosen === "peek" ? "half" : chosen;
  return { snap, setSnap: setChosen };
}

/** The empty dock's state: a failure wins over a request in flight (a retry keeps the error). */
function dockState(failed: boolean, waiting: boolean) {
  if (failed) return "failed";
  return waiting ? "loading" : "idle";
}

type SideCardsProps = {
  plan: PlanResponse | undefined;
  /** Show the right region (false after a failure or while an editor draft is open). */
  showRight: boolean;
  /**
   * Why the cards are hidden and inert, or null when they show: a playback (the dock
   * stays) or the Trip editor open over the plan (the dock goes too).
   */
  hiddenBy: HiddenBy | null;
};

/**
 * Desktop: the Trip card on the left and the right column (the demo banner over the Route
 * decision). They enter on the surfaces-enter signal in order (spec: Reveal): the demo
 * banner, the Trip card, the right card.
 */
function SideCards({ plan, showRight, hiddenBy }: SideCardsProps) {
  const reduced = usePrefersReducedMotion();
  const collapseMotion = useMemo(() => tripCardCollapseMotion(reduced), [reduced]);
  return (
    <>
      <Region
        target="planned-left"
        hiddenBy={hiddenBy}
        // Under the Stormline mark.
        className="pointer-events-none absolute top-[68px] left-4 z-20"
      >
        <RevealSurface order={ENTER_ORDER["planned-left"]} edge="left" layout="inline">
          <PlannedTripCard variant="desktop" collapseMotion={collapseMotion} />
        </RevealSurface>
      </Region>
      {showRight ? (
        <Region
          target="planned-right"
          hiddenBy={hiddenBy}
          // The Route decision is the last item and the one that shrinks and scrolls.
          className="absolute top-4 right-4 z-[15] flex flex-col [&>:last-child]:flex [&>:last-child]:min-h-0 [&>:last-child]:flex-col"
          style={{
            maxHeight: "calc(100% - var(--dock-reach) - 44px)",
            transition: "max-height var(--dock-collapse-timing, 0s)",
          }}
        >
          <RevealSurface order={ENTER_ORDER["demo-banner"]} edge="right" layout="inline">
            <div className="floating-card mb-3 p-1.5 empty:hidden">
              <DemoBanner />
            </div>
          </RevealSurface>
          <RevealSurface order={ENTER_ORDER["planned-right"]} edge="right" layout="inline">
            <RouteDecisionSlot plan={plan} variant="desktop" />
          </RevealSurface>
        </Region>
      ) : null}
    </>
  );
}

type RegionProps = {
  target: RegionTarget;
  hiddenBy: HiddenBy | null;
  className: string;
  style?: CSSProperties;
  children: ReactNode;
};

/**
 * A region's positioned wrapper. While it is hidden (a playback for the side cards, the
 * Trip editor for every region) it slides out to its edge, then is not drawn
 * (`visibility: hidden`) and inert. It comes back on its turn (planned-layout-motion.ts):
 * sliding after a playback, fading in place after the editor.
 */
function Region({ target, hiddenBy, className, style, children }: RegionProps) {
  const reduced = usePrefersReducedMotion();
  const backFrom = useLastHiddenBy(hiddenBy);
  const ref = useRef<HTMLDivElement>(null);
  // Drawn again in the same commit that shows it, before the editor hands focus back to its
  // launcher in here (motion would only turn it visible on its next frame).
  useLayoutEffect(() => {
    if (hiddenBy === null && ref.current) ref.current.style.visibility = "visible";
  }, [hiddenBy]);
  return (
    <motion.div
      ref={ref}
      data-testid={target}
      inert={hiddenBy !== null}
      className={className}
      style={style}
      // Already hidden or shown when it mounts: no slide.
      initial={false}
      animate={regionMotion({ target, hiddenBy, backFrom, reduced })}
      // motion's `transitionEnd` sometimes never lands (seen on the right card under load),
      // leaving a slid-out card drawn. Finish the hide here too, only when the animation
      // that ended was the hide and the region is still meant to be hidden.
      onAnimationComplete={(definition) => {
        const endedHide =
          typeof definition === "object" &&
          !Array.isArray(definition) &&
          "transitionEnd" in definition;
        // `inert` is the committed state: still hidden, not shown again since the hide began.
        const region = ref.current;
        if (endedHide && region?.inert) region.style.visibility = "hidden";
      }}
    >
      {children}
    </motion.div>
  );
}

/** What hid a region last (a playback until something hides it), which sets how it returns. */
function useLastHiddenBy(hiddenBy: HiddenBy | null): HiddenBy {
  const [last, setLast] = useState<HiddenBy>(hiddenBy ?? "playback");
  if (hiddenBy !== null && hiddenBy !== last) setLast(hiddenBy);
  return hiddenBy ?? last;
}

/**
 * The dock's positioned region along the bottom edge, as tall as the dock reaches. It
 * stays through a playback and leaves with the cards for the Trip editor.
 */
function DockRegion({
  hiddenBy = null,
  phone,
  children,
}: {
  hiddenBy?: HiddenBy | null;
  phone: boolean;
  children: ReactNode;
}) {
  return (
    <Region
      target="planned-dock"
      hiddenBy={hiddenBy}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-10"
      // The dock's full extent, whether or not it is collapsed (`--dock-reach` follows it).
      style={{ height: dockReachFor(phone) }}
    >
      <RevealSurface order={ENTER_ORDER["planned-dock"]} edge="bottom" className="z-10">
        {children}
      </RevealSurface>
    </Region>
  );
}

/** The dock, the status pill, the map controls and the pill: they share one playback session. */
function PlannedControls({
  plan,
  phone,
  phoneLanes,
  editing,
}: {
  plan: PlanResponse;
  phone: boolean;
  /** Phone: the dock shows the selected lane only, or every lane. */
  phoneLanes: "selected" | "all" | undefined;
  /** The Trip editor is open over the plan: every control is hidden and inert. */
  editing: boolean;
}) {
  const session = usePlaybackSession(plan);
  const hiddenBy = editing ? "edit" : null;
  return (
    <>
      <PlaybackOverlays plan={plan} onExit={session.exit} />
      {/* Its controls position themselves; hidden through inheritance, with no motion. */}
      <div
        className="contents"
        inert={editing}
        style={editing ? { visibility: "hidden" } : undefined}
      >
        <RouteMapControls plan={plan} />
      </div>
      {phone ? null : (
        <Region
          target="planned-pill"
          hiddenBy={hiddenBy}
          // Just above the dock, level with the zoom buttons and the credits' (i) on the
          // right (their corner sits 4px above the dock, plus MapLibre's 10px margin); it
          // slides with the dock.
          className="pointer-events-none absolute bottom-[calc(var(--dock-reach)+14px)] left-4 z-10 *:pointer-events-auto"
          style={{ transition: "bottom var(--dock-collapse-timing, 0s)" }}
        >
          <RevealSurface order={ENTER_ORDER["planned-pill"]} edge="bottom" layout="inline">
            <ForecastPillSlot plan={plan} />
          </RevealSurface>
        </Region>
      )}
      <DockRegion hiddenBy={hiddenBy} phone={phone}>
        <DockSlot
          kind="planned"
          plan={plan}
          session={session}
          phone={phone}
          phoneLanes={phoneLanes}
        />
      </DockRegion>
    </>
  );
}

/**
 * v6 `openForm`/`closeForm` around a session: what had focus in the cards when playback
 * started (inert drops it) gets it back when the cards return.
 */
function useRestoreFocusAfterPlayback(cinema: boolean) {
  const saved = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (cinema) {
      const active = document.activeElement;
      saved.current = active instanceof HTMLElement && active !== document.body ? active : null;
      return;
    }
    const back = saved.current;
    saved.current = null;
    // Focus that stayed outside the cards (the dock's play buttons) is left where it is.
    if (
      back?.isConnected &&
      (document.activeElement === document.body || !document.activeElement)
    ) {
      back.focus({ preventScroll: true });
    }
  }, [cinema]);
}

type PlanMapProps = {
  plan: PlanResponse | undefined;
  heatmapPlanId: string | undefined;
  dockHeight: number;
  /** The Trip editor is open over the plan: its layers fade out and its overlays leave. */
  editing: boolean;
  pageOverlays: ReactNode;
  children: ReactNode;
};

/**
 * The map with every feature's layers (`mapLayers`) and overlays (`mapOverlays`). It reads
 * the fractional Slider hour, so during playback only this subtree re-renders each frame;
 * `children` pass through unchanged.
 */
function PlanMap({
  plan,
  heatmapPlanId,
  dockHeight,
  editing,
  pageOverlays,
  children,
}: PlanMapProps) {
  // The Heatmap loads after the Trip plan, in its own request (ADR-0009). The reveal does not
  // wait for it, and it fades in only once the result surfaces have entered.
  const heatmapQuery = useHeatmapQuery(heatmapPlanId);
  useResetPlaybackOn(plan?.plan_id);
  useDropRouteHoverOn(plan);
  const hour = usePlaybackStore((s) => s.hour);
  const surfacesShown = useSurfacesShown();
  const heatmapLayers = useHeatmapLayers(plan ? heatmapQuery.data : undefined, hour, surfacesShown);

  const routeLayers = useRouteLayers(plan);
  const checkpointLayers = useCheckpointLayers(plan);
  const restStopLayers = useRestStopLayers(plan);
  const playbackLayers = usePlaybackLayers(plan, hour);
  const composed = useMemo(
    () => [
      ...heatmapLayers,
      ...routeLayers,
      ...restStopLayers,
      ...checkpointLayers,
      ...playbackLayers,
    ],
    [heatmapLayers, routeLayers, restStopLayers, checkpointLayers, playbackLayers],
  );
  const layers = useEditFade(composed, editing);
  const fitTo = useMemo(() => (plan ? routeBounds(plan) : null), [plan]);
  const overlays = useMemo(
    () => (
      <>
        {plan && !editing ? (
          <>
            <PlaybackMapOverlays plan={plan} />
            <CheckpointMapOverlays plan={plan} />
            <RestStopMapOverlays />
            <RouteMapOverlays plan={plan} dockHeight={dockHeight} />
          </>
        ) : null}
        {pageOverlays}
      </>
    ),
    [plan, editing, dockHeight, pageOverlays],
  );

  return (
    <MapShell
      layers={layers}
      fitTo={fitTo}
      pickingRadius={PICKING_RADIUS_PX}
      mapOverlays={overlays}
      // TomTom and Open-Meteo are credited while their data is on the map: a shown Trip plan.
      credits={plan ? "full" : "map"}
    >
      {children}
    </MapShell>
  );
}

/** Where the layers are in the editor's fade: as composed, faded out, waiting, fading back. */
type FadeState = "none" | "out" | "waiting" | "back";

/**
 * The map layers around the Trip editor (planned-layout-motion.ts, `map-layers`): clones of
 * the composed layers that fade to transparent (and stop picking) while the editor is open,
 * and back after it has left. Outside that the composed layers pass through untouched, so
 * each layer's own transitions stay as its feature set them.
 */
function useEditFade(composed: Layer[], editing: boolean): Layer[] {
  const reduced = usePrefersReducedMotion();
  const [state, setState] = useState<FadeState>(editing ? "out" : "none");
  const [wasEditing, setWasEditing] = useState(editing);
  if (editing !== wasEditing) {
    setWasEditing(editing);
    setState(editing ? "out" : "waiting");
  }
  const { out, back } = useMemo(
    () => ({
      out: timingOf(stepOf(EDIT_OUT, "map-layers"), reduced),
      back: timingOf(stepOf(EDIT_BACK, "map-layers"), reduced),
    }),
    [reduced],
  );
  useEffect(() => {
    if (state === "waiting") {
      const timer = setTimeout(() => setState("back"), back.at);
      return () => clearTimeout(timer);
    }
    if (state === "back") {
      const timer = setTimeout(() => setState("none"), back.duration);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [state, back.at, back.duration]);

  return useMemo(() => {
    if (state === "none") return composed;
    const hidden = state !== "back";
    const step = hidden ? out : back;
    return composed.map((layer) =>
      layer.clone({
        opacity: hidden ? 0 : layer.props.opacity,
        pickable: hidden ? false : layer.props.pickable,
        transitions: {
          ...layer.props.transitions,
          opacity: { duration: step.duration, easing: EASES[step.ease].fn },
        },
      }),
    );
  }, [composed, state, out, back]);
}
