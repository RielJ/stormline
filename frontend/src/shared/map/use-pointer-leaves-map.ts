import type { MapMouseEvent } from "maplibre-gl";
import { useEffect, useEffectEvent } from "react";
import { useMap } from "react-map-gl/maplibre";

/**
 * Calls `onLeave` when the pointer leaves the map container: a MapLibre `mouseout` whose
 * `relatedTarget` lies outside it (a card beside or over the map, or off the page). Moving
 * onto a marker or a popup inside the container is not leaving.
 *
 * deck.gl does not report a hover end when the pointer leaves the map from over a picked
 * object (a Route line, a Checkpoint dot, a Rest stop pin), so every hover state it feeds
 * (the Route focus, the Checkpoint and Rest stop tooltips) ends here as well. Call it inside
 * `<Map>` (MapShell's `mapOverlays`).
 */
export function usePointerLeavesMap(onLeave: () => void): void {
  const map = useMap().current?.getMap();
  const leave = useEffectEvent(onLeave);
  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    const onOut = (event: MapMouseEvent) => {
      const to = event.originalEvent.relatedTarget;
      if (to instanceof Node && container.contains(to)) return;
      leave();
    };
    map.on("mouseout", onOut);
    return () => {
      map.off("mouseout", onOut);
    };
  }, [map]);
}
