import type { Layer, PickingInfo } from "@deck.gl/core";
import { PathLayer } from "@deck.gl/layers";
import { useEffect, useMemo } from "react";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { hideRouteCard, showRouteCard } from "@/features/routes/hovered-route";
import { useTripStore } from "@/features/trip-form/trip-store";

type Rgba = [number, number, number, number];

const RECOMMENDED: Rgba = [37, 99, 235, 255];
const ALTERNATIVE: Rgba = [100, 116, 139, 200];
const HOVERED: Rgba = [234, 88, 12, 255];
/** A non-recommended Route chosen in the cards or lanes (v6 `selectRoute`). */
const SELECTED: Rgba = [15, 23, 42, 235];
const CASING: Rgba = [255, 255, 255, 230];

/** The Route the pointer is over on the map, so leaving it clears only its own highlight. */
let mapHoveredId: string | null = null;

/**
 * Hovering a Route line highlights it and shows its summary card beside the pointer
 * (MapShell's 8 px pick radius makes the thin line, mostly under Checkpoint dots, easy to
 * hit). Leaving it hides the card after 140 ms. During a Drive the line neither
 * highlights nor shows a card.
 */
function onRouteHover({ object, x, y }: PickingInfo<PlanRoute>): void {
  const { phase, mode } = usePlaybackStore.getState();
  const driving = mode === "one" && phase !== "idle";
  const { hoveredRouteId, setHoveredRouteId } = useTripStore.getState();
  if (object && !driving) {
    mapHoveredId = object.id;
    if (hoveredRouteId !== object.id) setHoveredRouteId(object.id);
    showRouteCard(object.id, { kind: "map", x, y });
    return;
  }
  leaveRouteOnMap({ now: driving });
}

/**
 * The pointer left the hovered Route line (or the map): clear its highlight and hide its card
 * after 140 ms (`now`: at once). Does nothing when no Route is hovered on the map.
 */
export function leaveRouteOnMap({ now = false }: { now?: boolean } = {}): void {
  if (mapHoveredId === null) return;
  const { hoveredRouteId, setHoveredRouteId } = useTripStore.getState();
  if (hoveredRouteId === mapHoveredId) setHoveredRouteId(null);
  mapHoveredId = null;
  hideRouteCard({ now });
}

/**
 * PathLayers drawing every Route; the Recommended route stands out (blue, wider, on a white
 * casing) and the hovered Route is drawn on top in orange.
 */
export function useRouteLayers(plan: PlanResponse | undefined): Layer[] {
  const hoveredRouteId = useTripStore((s) => s.hoveredRouteId);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);

  // A new plan moves or removes the hovered Route; drop its card.
  useEffect(() => {
    mapHoveredId = null;
    hideRouteCard({ now: true });
  }, [plan]);

  return useMemo(() => {
    if (!plan) return [];
    const recommendedId = plan.recommendation.route_id;
    const selectedId = selectedRouteId === recommendedId ? null : selectedRouteId;
    const colorOf = (route: PlanRoute): Rgba => {
      if (route.id === hoveredRouteId) return HOVERED;
      if (route.id === selectedId) return SELECTED;
      return route.id === recommendedId ? RECOMMENDED : ALTERNATIVE;
    };
    const widthOf = (route: PlanRoute) =>
      route.id === recommendedId || route.id === hoveredRouteId || route.id === selectedId ? 6 : 4;
    // Draw alternatives first, then the recommended and selected Routes, then the hovered
    // one on top.
    const zOf = (route: PlanRoute) =>
      route.id === hoveredRouteId
        ? 3
        : route.id === selectedId
          ? 2
          : route.id === recommendedId
            ? 1
            : 0;
    const data = plan.routes.toSorted((a, b) => zOf(a) - zOf(b));
    const recommended = plan.routes.filter((route) => route.id === recommendedId);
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
        getColor: colorOf,
        getWidth: widthOf,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        pickable: true,
        onHover: onRouteHover,
        updateTriggers: {
          getColor: [hoveredRouteId, recommendedId, selectedId],
          getWidth: [hoveredRouteId, selectedId],
        },
      }),
    ];
  }, [plan, hoveredRouteId, selectedRouteId]);
}
