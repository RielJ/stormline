import { MapboxOverlay, type MapboxOverlayProps } from "@deck.gl/mapbox";
import { useEffect, useRef, useState } from "react";
import { useMap } from "react-map-gl/maplibre";

/**
 * deck.gl layers drawn through MapLibre's overlay (interleaved with the base map).
 *
 * One MapboxOverlay lives as long as this component and is attached to the map once.
 * React StrictMode runs effects mount → unmount → mount in development. With
 * react-map-gl's `useControl`, that removes the overlay (finalizing its Deck) and adds it
 * back, so a second Deck attaches to MapLibre's WebGL context and the map can stay blank.
 * Here the removal waits a tick and a re-mount cancels it, so the overlay stays attached.
 */
/**
 * Every layer is flat on the ground, so they draw in list order (painter's order) instead
 * of depth-testing. With depth tests, coplanar paths (a Route's casing and line, the
 * driven trail) z-fight into speckles once the map is pitched for Drive.
 */
const FLAT = { depthCompare: "always", depthWriteEnabled: false } as const;

export function DeckOverlay(props: MapboxOverlayProps) {
  const map = useMap().current?.getMap();
  // A lazy initial state: one overlay per component, not one per render.
  const [overlay] = useState(
    () => new MapboxOverlay({ ...props, interleaved: true, parameters: FLAT }),
  );
  const pendingRemoval = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!map) return;
    clearTimeout(pendingRemoval.current);
    if (!map.hasControl(overlay)) map.addControl(overlay);
    return () => {
      pendingRemoval.current = setTimeout(() => {
        if (map.hasControl(overlay)) map.removeControl(overlay);
      }, 0);
    };
  }, [map, overlay]);

  // Before the overlay is attached this only stores the props; onAdd uses them.
  useEffect(() => {
    overlay.setProps({ ...props, interleaved: true, parameters: FLAT });
  });

  return null;
}
