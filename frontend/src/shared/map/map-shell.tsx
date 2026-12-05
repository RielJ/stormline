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
};

const FIT_DURATION_MS = 1200;

/**
 * Every data source's credit, always shown in full (story 77): the tiles' own credit arrives
 * only with the style, so all four are listed here.
 */
const CREDITS = [
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>',
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a>',
  'Weather: <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC-BY 4.0</a>)',
  'Routing: <a href="https://www.tomtom.com/" target="_blank" rel="noreferrer">TomTom</a>',
];

export function MapShell({
  layers,
  fitTo,
  pickingRadius = 0,
  children,
  mapOverlays,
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
          <AttributionControl position="bottom-left" compact={false} customAttribution={CREDITS} />
          <NavigationControl position="bottom-right" showCompass={false} />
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
