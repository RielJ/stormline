import { LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Skeleton } from "@/shared/ui/skeleton";
import { usePlanQuery } from "@/shared/api/plan-query";
import type { PlanResponse } from "@/shared/api/types";
import { DOCK, dockReachFor } from "@/shared/layout/layout-metrics";
import { useIsPhone } from "@/shared/layout/use-is-phone";
import { MapShell } from "@/shared/map/map-shell";
import { PhoneSheet } from "@/app/phone-sheet";
import { WakingServer } from "@/app/waking-server";
import { CheckpointDrawer, CheckpointRing } from "@/features/checkpoints/checkpoint-drawer";
import { CheckpointTooltip } from "@/features/checkpoints/checkpoint-tooltip";
import { useCheckpointLayers } from "@/features/checkpoints/checkpoint-layer";
import { useHeatmapLayers } from "@/features/heatmap/heatmap-layer";
import { useHeatmapQuery } from "@/features/heatmap/use-heatmap-query";
import { DriveBubble } from "@/features/playback/drive-bubble";
import { usePlaybackLayers } from "@/features/playback/playback-layers";
import { usePlaybackStore, useResetPlaybackOn } from "@/features/playback/playback-store";
import { StatusPill } from "@/features/playback/status-pill";
import { usePlaybackSession } from "@/features/playback/use-playback-session";
import { RecommendationCard } from "@/features/recommendation/recommendation-card";
import { useRestStopLayers } from "@/features/rest-stops/rest-stop-layer";
import { RestStopTooltip } from "@/features/rest-stops/rest-stop-tooltip";
import { KeyNodePins } from "@/features/routes/key-node-pins";
import { routeBounds } from "@/features/routes/route-bounds";
import { RouteHoverCard } from "@/features/routes/route-hover-card";
import { useRouteLayers } from "@/features/routes/route-layer";
import { useStressScenarioShown } from "@/features/stress-scenario/use-stress-scenario-shown";
import { RouteDock, type HeatmapState } from "@/features/timeline/route-dock";
import { TripCard, TripFormBody, TripSummaryLine } from "@/features/trip-form/trip-card";
import { usePlanRequest, useTripStore, useViewedRoute } from "@/features/trip-form/trip-store";

/** Lets a pointer near a thin Route line under Checkpoint dots still pick it (ticket 18). */
const PICKING_RADIUS_PX = 8;

/** The key-node pins step this often during Drive, so they do not re-render every frame. */
const PIN_STEP_H = 0.1;

/**
 * The single page (v6 "Day shift"): a full-bleed light map, the Trip card on the left, the
 * Recommendation card on the right and the Route lanes dock at the bottom. On a phone the
 * cards share one bottom sheet above a compact dock.
 */
export function PlanPage() {
  const request = usePlanRequest();
  const planQuery = usePlanQuery(request);
  const { data: plan, isPlaceholderData } = planQuery;
  const scenario = useTripStore((s) => s.scenario);
  const stressScenario = useStressScenarioShown({
    scenario,
    hasPlan: plan !== undefined,
    isPlaceholderData,
  });
  const phone = useIsPhone();
  // Only phase changes re-render the page; the hour stays inside PlanMap.
  const cinema = usePlaybackStore((s) => (s.phase === "idle" ? undefined : s.mode));
  const reach = dockReachFor(phone);

  const status = <Planning isFetching={planQuery.isFetching} />;
  const error = planQuery.error ? <PlanError error={planQuery.error} /> : null;

  return (
    <main
      className="relative h-dvh w-full overflow-hidden bg-slate-100"
      data-cinema={cinema}
      style={{ "--dock-reach": `${reach}px` } as CSSProperties}
    >
      <h1 className="sr-only">Weather-Aware Truck Routing</h1>
      <PlanMap plan={plan} dockHeight={reach}>
        <Overlays
          plan={plan}
          phone={phone}
          stressScenario={stressScenario}
          status={status}
          error={error}
        />
      </PlanMap>
      <WakingServer />
    </main>
  );
}

/**
 * The routing error with the provider's message. It takes the top of the Recommendation
 * card, where it is in view without scrolling the form; the form stays editable.
 */
function PlanError({ error }: { error: Error }) {
  return (
    <Alert variant="destructive" data-testid="plan-error">
      <AlertTitle>Could not plan this trip</AlertTitle>
      <AlertDescription>{error.message} Change the Trip to try again.</AlertDescription>
    </Alert>
  );
}

/** The planning state, under the form that started it. */
function Planning({ isFetching }: { isFetching: boolean }) {
  return isFetching ? (
    <p role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
      Planning…
    </p>
  ) : null;
}

type OverlaysProps = {
  plan: PlanResponse | undefined;
  phone: boolean;
  stressScenario: boolean;
  status: ReactNode;
  /** The routing error, if the last plan request failed. */
  error: ReactNode;
};

/**
 * Everything floating over the map. It is created by PlanPage, so the per-frame renders of
 * PlanMap pass it through unchanged.
 */
function Overlays({ plan, phone, stressScenario, status, error }: OverlaysProps) {
  const cinema = usePlaybackStore((s) => s.phase !== "idle");
  useRestoreFocusAfterPlayback(cinema);

  // A failed first plan shows the error alone: a skeleton would promise a plan that is not coming.
  const reco = (
    <div className="flex flex-col gap-3">
      {error}
      {plan ? <RecommendationCard plan={plan} /> : error ? null : <RecommendationSkeleton />}
    </div>
  );

  return (
    <>
      <CheckpointTooltip />
      <RestStopTooltip />
      {phone ? (
        <PhoneSheet hidden={cinema}>
          <div className="flex flex-col">
            <div className="px-4 pb-3">
              <TripSummaryLine />
            </div>
            <div className="border-t px-4 py-3.5">{reco}</div>
            <div className="border-t">
              <TripFormBody status={status} />
            </div>
          </div>
        </PhoneSheet>
      ) : (
        <>
          <div
            data-testid="trip-card"
            inert={cinema}
            className="cinema-left absolute top-4 left-4 z-20"
          >
            <TripCard stressScenario={stressScenario} status={status} />
          </div>
          <aside
            aria-label="Recommended route"
            data-testid="recommendation-card"
            inert={cinema}
            className="cinema-right floating-card absolute top-4 right-4 z-[15] w-[344px] overflow-auto overscroll-contain p-3.5 max-[1240px]:w-[316px]"
            style={{ maxHeight: "calc(100% - var(--dock-reach) - 44px)" }}
          >
            {reco}
          </aside>
        </>
      )}
      {plan ? (
        <PlanControls plan={plan} phone={phone} stressScenario={stressScenario} />
      ) : (
        <DockSkeleton phone={phone} />
      )}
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

/** The dock, the status pill and the drawer: they share one playback session. */
function PlanControls({
  plan,
  phone,
  stressScenario,
}: {
  plan: PlanResponse;
  phone: boolean;
  stressScenario: boolean;
}) {
  const session = usePlaybackSession(plan);
  const viewed = useViewedRoute(plan);
  const heatmapQuery = useHeatmapQuery(plan.plan_id);
  const heatmap: HeatmapState = {
    heatmap: heatmapQuery.data,
    isPending: heatmapQuery.isPending,
    isError: heatmapQuery.isError,
    onRetry: () => void heatmapQuery.refetch(),
  };

  return (
    <>
      <StatusPill plan={plan} onExit={session.exit} />
      <CheckpointDrawer plan={plan} />
      <RouteDock
        plan={plan}
        heatmap={heatmap}
        session={session}
        viewed={viewed}
        stressScenario={stressScenario}
        compact={phone}
      />
    </>
  );
}

function RecommendationSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-3.5">
      <div className="flex items-center gap-2.5">
        <Skeleton className="size-[34px]" />
        <div className="grid flex-1 gap-2">
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-[11px] w-4/5" />
        </div>
      </div>
      <Skeleton className="h-3" />
      <Skeleton className="h-9" />
    </div>
  );
}

function DockSkeleton({ phone }: { phone: boolean }) {
  return (
    <section
      aria-label="Route timeline"
      aria-busy
      className="floating-card absolute inset-x-2 z-10 flex flex-col gap-3 p-4 md:inset-x-3"
      style={
        phone
          ? { height: DOCK.phone.height, bottom: DOCK.phone.gap }
          : { height: DOCK.desktop.height, bottom: DOCK.desktop.gap }
      }
    >
      {[70, 55, 85].map((w) => (
        <Skeleton key={w} className="h-3" style={{ width: `${w}%` }} />
      ))}
    </section>
  );
}

type PlanMapProps = {
  plan: PlanResponse | undefined;
  dockHeight: number;
  children: ReactNode;
};

/**
 * The map and its layers. It reads the fractional Slider hour, so during playback only
 * this subtree re-renders each frame; `children` pass through unchanged.
 */
function PlanMap({ plan, dockHeight, children }: PlanMapProps) {
  // The Heatmap loads after the Trip plan, in its own request (ADR-0009).
  const planId = plan?.plan_id;
  const heatmapQuery = useHeatmapQuery(planId);
  useResetPlaybackOn(planId);
  const hour = usePlaybackStore((s) => s.hour);
  const heatmapLayers = useHeatmapLayers(heatmapQuery.data, hour);

  const routeLayers = useRouteLayers(plan);
  const checkpointLayers = useCheckpointLayers(plan);
  const restStopLayers = useRestStopLayers(plan);
  const playbackLayers = usePlaybackLayers(plan, hour);
  const layers = useMemo(
    () => [
      ...heatmapLayers,
      ...routeLayers,
      ...restStopLayers,
      ...checkpointLayers,
      ...playbackLayers,
    ],
    [heatmapLayers, routeLayers, restStopLayers, checkpointLayers, playbackLayers],
  );
  const fitTo = useMemo(() => (plan ? routeBounds(plan) : null), [plan]);
  const overlays = useMemo(
    () =>
      plan ? (
        <>
          <DriveBubble plan={plan} />
          <DrivePins plan={plan} />
          <CheckpointRing plan={plan} />
          <RouteHoverCard plan={plan} dockHeight={dockHeight} />
        </>
      ) : null,
    [plan, dockHeight],
  );

  return (
    <MapShell
      layers={layers}
      fitTo={fitTo}
      pickingRadius={PICKING_RADIUS_PX}
      mapOverlays={overlays}
    >
      {children}
    </MapShell>
  );
}

/** During Drive, the driven Route's key-node pins, lit as the truck passes them. */
function DrivePins({ plan }: { plan: PlanResponse }) {
  const routeId = usePlaybackStore((s) =>
    s.phase !== "idle" && s.mode === "one" ? s.routeId : null,
  );
  const upTo = usePlaybackStore((s) => Math.floor(s.hour / PIN_STEP_H) * PIN_STEP_H);
  const route = plan.routes.find((r) => r.id === routeId);
  return route ? <KeyNodePins route={route} upTo={upTo} /> : null;
}
