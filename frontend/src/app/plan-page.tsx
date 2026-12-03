import { useMemo } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { usePlanQuery } from "@/shared/api/plan-query";
import { MapShell } from "@/shared/map/map-shell";
import { CheckpointTooltip } from "@/features/checkpoints/checkpoint-tooltip";
import { useCheckpointLayers } from "@/features/checkpoints/checkpoint-layer";
import { useHeatmapLayers } from "@/features/heatmap/heatmap-layer";
import { HeatmapSlider } from "@/features/heatmap/heatmap-slider";
import { useResetSliderHourOn, useSliderHour } from "@/features/heatmap/slider-hour-store";
import { useHeatmapQuery } from "@/features/heatmap/use-heatmap-query";
import { useRestStopLayers } from "@/features/rest-stops/rest-stop-layer";
import { RestStopTooltip } from "@/features/rest-stops/rest-stop-tooltip";
import { routeBounds } from "@/features/routes/route-bounds";
import { RouteCards } from "@/features/routes/route-cards";
import { useRouteLayers } from "@/features/routes/route-layer";
import { StressScenarioBadge } from "@/features/stress-scenario/stress-scenario-badge";
import { useStressScenarioShown } from "@/features/stress-scenario/use-stress-scenario-shown";
import { TripForm } from "@/features/trip-form/trip-form";
import { usePlanRequest, useTripStore } from "@/features/trip-form/trip-store";

/** The single page: Trip form and Route cards in a side panel, the map beside it. */
export function PlanPage() {
  const request = usePlanRequest();
  const { data: plan, error, isFetching, isPlaceholderData } = usePlanQuery(request);
  const scenario = useTripStore((s) => s.scenario);
  const stressScenario = useStressScenarioShown({
    scenario,
    hasPlan: plan !== undefined,
    isPlaceholderData,
  });

  // The Heatmap loads after the Trip plan, in its own request (ADR-0009).
  const planId = plan?.plan_id;
  const heatmapQuery = useHeatmapQuery(planId);
  useResetSliderHourOn(planId);
  const sliderHour = useSliderHour((s) => s.hour);
  const heatmapLayers = useHeatmapLayers(heatmapQuery.data, sliderHour);

  const routeLayers = useRouteLayers(plan);
  const checkpointLayers = useCheckpointLayers(plan);
  const restStopLayers = useRestStopLayers(plan);
  const layers = useMemo(
    () => [...heatmapLayers, ...routeLayers, ...restStopLayers, ...checkpointLayers],
    [heatmapLayers, routeLayers, restStopLayers, checkpointLayers],
  );
  const fitTo = useMemo(() => (plan ? routeBounds(plan) : null), [plan]);

  return (
    <div className="flex h-dvh w-full">
      <aside className="flex w-96 shrink-0 flex-col gap-6 overflow-y-auto border-r p-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">Weather-Aware Truck Routing</h1>
          <p className="text-sm text-muted-foreground">
            Plan a haul and see the weather risk along each Route.
          </p>
          {stressScenario ? <StressScenarioBadge className="mt-1" /> : null}
        </header>
        <TripForm />
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Could not plan this trip</AlertTitle>
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        ) : null}
        {isFetching ? <p className="text-sm text-muted-foreground">Planning…</p> : null}
        {plan ? <RouteCards plan={plan} /> : null}
      </aside>
      <main className="min-w-0 flex-1">
        <MapShell layers={layers} fitTo={fitTo}>
          <CheckpointTooltip />
          <RestStopTooltip />
          {stressScenario ? (
            <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center">
              <StressScenarioBadge />
            </div>
          ) : null}
          {plan ? (
            <div className="absolute inset-x-4 bottom-8 mx-auto max-w-xl">
              <HeatmapSlider
                heatmap={heatmapQuery.data}
                isPending={heatmapQuery.isPending}
                isError={heatmapQuery.isError}
                onRetry={() => void heatmapQuery.refetch()}
                timeZone={plan.timezone}
                stressScenario={stressScenario}
              />
            </div>
          ) : null}
        </MapShell>
      </main>
    </div>
  );
}
