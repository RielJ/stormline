import type { CSSProperties } from "react";

import { dockReachFor } from "@/shared/layout/layout-metrics";
import { useIsPhone } from "@/shared/layout/use-is-phone";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { PlannedLayout } from "@/app/planned-layout";
import { AmbientTrucks } from "@/features/ambient-trucks/ambient-trucks";
import { MapPickMode } from "@/features/map-pick/map-pick-mode";
import { usePickStore } from "@/features/map-pick/pick-store";
import { FailureCard } from "@/features/planning-status/failure-card";
import { PlanningStatusStage } from "@/features/planning-status/waiting-card";
import { useRevealController } from "@/features/reveal/reveal-controller";
import { usePlanRevealed, useRevealPhase, useSurfacesStage } from "@/features/reveal/reveal-store";
import { dockCollapseTiming, useDockCollapseStore } from "@/features/timeline/dock-collapse";
import { useMarkPlanned, useSubmittedPlan } from "@/features/trip-form/plan-status";
import { useDraftOpen, useTripStore } from "@/features/trip-form/trip-store";
import { useUrlSync } from "@/features/trip-form/url-sync";
import { useRecordRecentTrip } from "@/features/trip-history/recent-trips-store";
import { Landing } from "@/features/landing/landing";
import { StormlineMark } from "@/features/landing/stormline-mark";
import { TripEditor } from "@/features/trip-editor/trip-editor";

/** The page's own overlays inside `<Map>`; stable, so the map's overlay list stays memoized. */
const PAGE_MAP_OVERLAYS = (
  <>
    {/* It hides itself while a Trip plan is shown (ticket 08 owns that rule). */}
    <AmbientTrucks />
    <MapPickMode />
  </>
);

/**
 * The single page (v6 "Day shift"): one full-bleed map from the landing through planning
 * and playback. It owns the planning state (the submitted Trip, its plan, the reveal and a
 * failure) and hands the result to the Planned layout, which places every result region.
 */
export function PlanPage() {
  useUrlSync();
  // The Trip plan belongs to the submitted snapshot, never to the Trip being edited.
  const { submitted, query: planQuery } = useSubmittedPlan();
  useMarkPlanned(submitted, planQuery.data);
  useRecordRecentTrip(submitted, planQuery);
  // An open editor draft hides the Trip plan and every result until Cancel or Re-plan. The
  // Trip plan reaches the map and cards only once its reveal starts: the Waiting card first.
  const draftOpen = useDraftOpen();
  const revealed = usePlanRevealed();
  const revealPhase = useRevealPhase();
  // The map credits follow the dock: down while it is hidden, up as it enters (index.css).
  const surfacesStage = useSurfacesStage();
  const plan = draftOpen || !revealed ? undefined : planQuery.data;
  // The Heatmap request starts with the plan response, not with the reveal (ADR-0009).
  const heatmapPlanId = draftOpen ? undefined : planQuery.data?.plan_id;
  const phone = useIsPhone();
  // The Route timeline dock appears once both places are set (or a plan is shown); before
  // that the cards and the map credits reach down to the bottom edge.
  const hasPlaces = useTripStore((s) => s.origin !== null && s.destination !== null);
  const showDock = !draftOpen && (hasPlaces || plan !== undefined);
  // The overlays above the dock follow its collapse to the control bar; the camera does not
  // (its paddings come from `cameraPads`, which ignore the collapse).
  const dockCollapsed = useDockCollapseStore((s) => s.collapsed);
  const reach = showDock ? dockReachFor(phone, dockCollapsed) : 0;
  const reduced = usePrefersReducedMotion();
  // "Choose on map": the phone sheet slides away like in a playback (index.css).
  const picking = usePickStore((s) => s.field !== null);

  // A failed planning action: one clean card where the Waiting card was (a Retry is waiting).
  const failed = planQuery.isError && !planQuery.isFetching && !draftOpen;
  const failure =
    failed && planQuery.error ? (
      <FailureCard error={planQuery.error} onRetry={() => void planQuery.refetch()} />
    ) : null;

  return (
    <>
      <main
        className="relative h-dvh w-full overflow-hidden bg-slate-100"
        data-picking={picking || undefined}
        data-dock={showDock || undefined}
        // The reveal phase, for tests: idle | waiting | revealing | done.
        data-reveal-phase={revealPhase}
        data-surfaces={surfacesStage}
        style={
          {
            "--dock-reach": `${reach}px`,
            // The dock's slide, for the overlays that move with it (`0s` under reduced motion).
            "--dock-collapse-timing": dockCollapseTiming(reduced),
          } as CSSProperties
        }
      >
        <h1 className="sr-only">Weather-Aware Truck Routing</h1>
        <PlannedLayout
          plan={plan}
          heatmapPlanId={heatmapPlanId}
          phone={phone}
          failed={failed}
          waiting={submitted !== null}
          results={!draftOpen}
          showDock={showDock}
          dockReach={reach}
          pageMapOverlays={PAGE_MAP_OVERLAYS}
          stage={<PlanningStatusStage failure={failure} />}
        >
          <RevealDriver />
          {/* Mount points that later tickets fill in their own folders (contract C2). */}
          <TripEditor />
          <Landing />
        </PlannedLayout>
      </main>
      {/* Outside main, so it stays usable while the Trip editor makes the page inert. */}
      <StormlineMark />
    </>
  );
}

/** Drives the Waiting card and the reveal; inside the map, as it moves the camera. */
function RevealDriver() {
  useRevealController();
  return null;
}
