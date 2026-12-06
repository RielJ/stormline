import "maplibre-gl/dist/maplibre-gl.css";

import type { Layer } from "@deck.gl/core";
import type { Map as MaplibreMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AttributionControl, Map, NavigationControl, type MapRef } from "react-map-gl/maplibre";

import type { Bounds } from "@/shared/map/bounds";
import { DeckOverlay } from "@/shared/map/deck-overlay";
import { createMapCamera, layoutPads, MapCameraContext } from "@/shared/map/map-camera";
import { INITIAL_VIEW, OPENFREEMAP_STYLE } from "@/shared/map/map-style";
import { MapVeil } from "@/shared/motion/veil";

type MapShellProps = {
  /** deck.gl layers, bottom first. */
  layers: Layer[];
  /** When this changes to a new box, the map moves to frame it. */
  fitTo: Bounds | null;
  /** deck.gl picks objects within this many pixels of the pointer (deck's default is 0). */
  pickingRadius?: number;
  /** Overlays positioned over the map (tooltips, legends). They may call `useMapCamera()`. */
  children?: ReactNode;
  /**
   * Rendered inside `<Map>`, after the deck.gl overlay: these get react-map-gl's MapContext
   * (`useMap()`, `<Marker>`) as well as `useMapCamera()`.
   */
  mapOverlays?: ReactNode;
  /**
   * `full` while a Trip plan is shown (its TomTom Routes and Open-Meteo forecasts are on the
   * map): every source, folded into an (i) beside the zoom buttons that opens on hover or
   * focus. `map` otherwise (the landing's micro-trips and pockets are synthetic): only the
   * style's tile credit, in full beside the zoom buttons.
   */
  credits?: MapCredits;
};

type MapCredits = "full" | "map";

const FIT_DURATION_MS = 1200;

/**
 * Credits for the data the map style does not credit itself, shown in full with a Trip plan (story 77).
 * The style's tile source adds "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", so
 * listing those here would show them twice.
 */
const CREDITS = [
  'Weather: <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC-BY 4.0</a>)',
  'Routing: <a href="https://www.tomtom.com/" target="_blank" rel="noreferrer">TomTom</a>',
];

export function MapShell({
  layers,
  fitTo,
  pickingRadius = 0,
  children,
  mapOverlays,
  credits = "full",
}: MapShellProps) {
  const mapRef = useRef<MapRef>(null);
  // The camera handle needs the map instance; it exists once the map has loaded.
  const [map, setMap] = useState<MaplibreMap | null>(null);

  // Sync the external map camera with the latest bounds.
  useEffect(() => {
    const ref = mapRef.current;
    if (!fitTo || !ref) return;
    // Frame the Routes between the cards and above the dock (the layout's idle pad).
    ref.fitBounds(fitTo, { padding: layoutPads(ref.getMap()).idle, duration: FIT_DURATION_MS });
  }, [fitTo]);

  const camera = useMemo(() => createMapCamera(map, fitTo), [map, fitTo]);

  // The folded credits open on hover and focus (index.css). A click or tap on the (i) pins
  // them open or closed instead of reaching MapLibre's toggle and the native <details>
  // toggle, which would close the <details> and hide the credits even while hovered.
  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    const pin = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest(".maplibregl-compact > .maplibregl-ctrl-attrib-button");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      button.parentElement?.classList.toggle("credits-pinned");
    };
    container.addEventListener("click", pin, true);
    return () => container.removeEventListener("click", pin, true);
  }, [map]);

  return (
    <MapCameraContext value={camera}>
      <div className="relative size-full">
        <Map
          ref={mapRef}
          onLoad={(event) => setMap(event.target)}
          initialViewState={INITIAL_VIEW}
          mapStyle={OPENFREEMAP_STYLE}
          style={{ width: "100%", height: "100%" }}
          attributionControl={false}
        >
          <NavigationControl position="bottom-right" showCompass={false} />
          {/* The control reads its options once, so each mode mounts its own. */}
          {credits === "full" ? (
            <AttributionControl
              key="full"
              position="bottom-right"
              compact
              customAttribution={CREDITS}
            />
          ) : (
            <AttributionControl key="map" position="bottom-right" compact={false} />
          )}
          <DeckOverlay layers={layers} pickingRadius={pickingRadius} />
          {/* Over the canvas, under markers, popups and the cards (useVeil drives it). */}
          <MapVeil />
          {mapOverlays}
        </Map>
        {children}
      </div>
    </MapCameraContext>
  );
}
