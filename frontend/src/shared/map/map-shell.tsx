import "maplibre-gl/dist/maplibre-gl.css";

import type { Layer } from "@deck.gl/core";
import type { Map as MaplibreMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Map, NavigationControl, type MapRef } from "react-map-gl/maplibre";

import type { Bounds } from "@/shared/map/bounds";
import { DeckOverlay } from "@/shared/map/deck-overlay";
import { createMapCamera, MapCameraContext } from "@/shared/map/map-camera";
import { INITIAL_VIEW, OPENFREEMAP_STYLE } from "@/shared/map/map-style";

type MapShellProps = {
  /** deck.gl layers, bottom first. */
  layers: Layer[];
  /** When this changes to a new box, the map moves to frame it. */
  fitTo: Bounds | null;
  /** deck.gl picks objects within this many pixels of the pointer (deck's default is 0). */
  pickingRadius?: number;
  /** Overlays positioned over the map (tooltips, legends). They may call `useMapCamera()`. */
  children?: ReactNode;
};

const FIT_PADDING = 48;
const FIT_DURATION_MS = 1200;

export function MapShell({ layers, fitTo, pickingRadius = 0, children }: MapShellProps) {
  const mapRef = useRef<MapRef>(null);
  // The camera handle needs the map instance; it exists once the map has loaded.
  const [map, setMap] = useState<MaplibreMap | null>(null);

  // Sync the external map camera with the latest bounds.
  useEffect(() => {
    if (!fitTo) return;
    mapRef.current?.fitBounds(fitTo, { padding: FIT_PADDING, duration: FIT_DURATION_MS });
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
        >
          <NavigationControl position="top-right" />
          <DeckOverlay layers={layers} pickingRadius={pickingRadius} />
        </Map>
        {children}
      </div>
    </MapCameraContext>
  );
}
