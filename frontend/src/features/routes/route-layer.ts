import type { Layer, PickingInfo } from "@deck.gl/core";
import { PathLayer } from "@deck.gl/layers";
import { useMemo } from "react";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { EMPHASIS_RANK, type RouteEmphasis } from "@/features/routes/route-focus";
import { routeFocusStore, useRouteFocus } from "@/features/routes/use-route-focus";

type Rgba = [number, number, number, number];

const COLORS: Record<RouteEmphasis, Rgba> = {
  hovered: [234, 88, 12, 255],
  /** A non-recommended Route chosen in the cards or lanes (v6 `selectRoute`). */
  selected: [15, 23, 42, 235],
  recommended: [37, 99, 235, 255],
  other: [100, 116, 139, 200],
};
const CASING: Rgba = [255, 255, 255, 230];

/**
 * Hovering a Route line highlights it and shows its summary card beside the pointer
 * (MapShell's 8 px pick radius makes the thin line, mostly under Checkpoint dots, easy to
 * hit). Leaving it hides the card after 140 ms. The Route focus ignores it during a Drive.
 */
function onRouteHover({ object, x, y }: PickingInfo<PlanRoute>): void {
  if (object)
    routeFocusStore.hover({ routeId: object.id, source: "map", anchor: { kind: "map", x, y } });
  else routeFocusStore.leave("map");
}

/**
 * PathLayers drawing every Route by its Route focus: the Recommended route on a white casing,
 * then hovered > selected > recommended > others in colour, width and draw order.
 */
export function useRouteLayers(plan: PlanResponse | undefined): Layer[] {
  const focus = useRouteFocus(plan);

  return useMemo(() => {
    if (!plan || !focus) return [];
    const emphasisOf = (route: PlanRoute) => focus.get(route.id)?.emphasis ?? "other";
    const data = plan.routes.toSorted(
      (a, b) => EMPHASIS_RANK[emphasisOf(a)] - EMPHASIS_RANK[emphasisOf(b)],
    );
    const recommended = plan.routes.filter((route) => focus.get(route.id)?.recommended);
    return [
      new PathLayer<PlanRoute>({
        id: "route-recommended-casing",
        data: recommended,
        getPath: (route) => route.polyline,
        getColor: CASING,
        getWidth: 10,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
      }),
      new PathLayer<PlanRoute>({
        id: "routes",
        data,
        getPath: (route) => route.polyline,
        getColor: (route) => COLORS[emphasisOf(route)],
        getWidth: (route) => (emphasisOf(route) === "other" ? 4 : 6),
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        pickable: true,
        onHover: onRouteHover,
        updateTriggers: { getColor: [focus], getWidth: [focus] },
      }),
    ];
  }, [plan, focus]);
}
