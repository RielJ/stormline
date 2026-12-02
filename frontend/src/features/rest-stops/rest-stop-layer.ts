import type { Layer, PickingInfo } from "@deck.gl/core";
import { IconLayer } from "@deck.gl/layers";
import { useEffect, useMemo } from "react";

import type { PlanResponse, RestStop } from "@/shared/api/types";
import { useHoveredRestStop } from "@/features/rest-stops/hovered-rest-stop";
import { PIN_HEIGHT, PIN_WIDTH, REST_STOP_STYLES } from "@/features/rest-stops/rest-stop-style";
import { routeLabel } from "@/features/routes/route-format";
import { useTripStore } from "@/features/trip-form/trip-store";

type RestStopDatum = {
  restStop: RestStop;
  routeId: string;
  routeLabel: string;
  /** 0 alternative, 1 recommended, 2 hovered: higher draws on top and stands out. */
  z: number;
};

const NO_LAYERS: Layer[] = [];
// Only the alpha is used for non-mask icons: alternatives' pins are faded.
const OPAQUE: [number, number, number, number] = [255, 255, 255, 255];
const FADED: [number, number, number, number] = [255, 255, 255, 150];

/** Rest stop pins for every Route; the recommended and hovered Routes' pins stand out. */
export function useRestStopLayers(plan: PlanResponse | undefined): Layer[] {
  const hoveredRouteId = useTripStore((s) => s.hoveredRouteId);

  // A new plan moves or removes the hovered Rest stop; drop its tooltip.
  useEffect(() => {
    useHoveredRestStop.getState().setHovered(null);
  }, [plan]);

  const data = useMemo<RestStopDatum[]>(() => {
    if (!plan) return [];
    const recommendedId = plan.recommendation.route_id;
    return plan.routes
      .flatMap((route, index) => {
        const z = route.id === hoveredRouteId ? 2 : route.id === recommendedId ? 1 : 0;
        return route.rest_stops.map((restStop) => ({
          restStop,
          routeId: route.id,
          routeLabel: routeLabel(index),
          z,
        }));
      })
      .toSorted((a, b) => a.z - b.z);
  }, [plan, hoveredRouteId]);

  const timeZone = plan?.timezone;

  return useMemo(() => {
    if (!timeZone || data.length === 0) return NO_LAYERS;
    const { setHovered } = useHoveredRestStop.getState();
    return [
      new IconLayer<RestStopDatum>({
        id: "rest-stops",
        data,
        getPosition: (d) => d.restStop.position,
        getIcon: (d) => ({
          id: d.restStop.kind,
          url: REST_STOP_STYLES[d.restStop.kind].pinUrl,
          width: PIN_WIDTH,
          height: PIN_HEIGHT,
          anchorY: PIN_HEIGHT,
        }),
        getSize: (d) => (d.z > 0 ? 32 : 24),
        sizeUnits: "pixels",
        getColor: (d) => (d.z > 0 ? OPAQUE : FADED),
        pickable: true,
        autoHighlight: true,
        onHover: ({ object, x, y }: PickingInfo<RestStopDatum>) => {
          setHovered(
            object
              ? { restStop: object.restStop, routeLabel: object.routeLabel, timeZone, x, y }
              : null,
          );
        },
      }),
    ];
  }, [data, timeZone]);
}
