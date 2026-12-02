import type { Layer } from "@deck.gl/core";
import { PathLayer } from "@deck.gl/layers";
import { useMemo } from "react";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { useTripStore } from "@/features/trip-form/trip-store";

type Rgba = [number, number, number, number];

const RECOMMENDED: Rgba = [37, 99, 235, 255];
const ALTERNATIVE: Rgba = [100, 116, 139, 200];
const HOVERED: Rgba = [234, 88, 12, 255];

/** One PathLayer drawing every Route; the recommended and hovered Routes stand out. */
export function useRouteLayers(plan: PlanResponse | undefined): Layer[] {
  const hoveredRouteId = useTripStore((s) => s.hoveredRouteId);

  return useMemo(() => {
    if (!plan) return [];
    const recommendedId = plan.recommendation.route_id;
    const colorOf = (route: PlanRoute): Rgba => {
      if (route.id === hoveredRouteId) return HOVERED;
      return route.id === recommendedId ? RECOMMENDED : ALTERNATIVE;
    };
    const widthOf = (route: PlanRoute) =>
      route.id === recommendedId || route.id === hoveredRouteId ? 6 : 4;
    // Draw alternatives first, then the recommended Route, then the hovered one on top.
    const zOf = (route: PlanRoute) =>
      route.id === hoveredRouteId ? 2 : route.id === recommendedId ? 1 : 0;
    const data = plan.routes.toSorted((a, b) => zOf(a) - zOf(b));
    return [
      new PathLayer<PlanRoute>({
        id: "routes",
        data,
        getPath: (route) => route.polyline,
        getColor: colorOf,
        getWidth: widthOf,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        updateTriggers: { getColor: [hoveredRouteId, recommendedId], getWidth: [hoveredRouteId] },
      }),
    ];
  }, [plan, hoveredRouteId]);
}
