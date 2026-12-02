import "maplibre-gl/dist/maplibre-gl.css";

import type { Layer } from "@deck.gl/core";
import { useEffect, useRef, type ReactNode } from "react";
import { Map, NavigationControl, type MapRef } from "react-map-gl/maplibre";

import type { Bounds } from "@/shared/map/bounds";
import { DeckOverlay } from "@/shared/map/deck-overlay";
import { INITIAL_VIEW, OPENFREEMAP_STYLE } from "@/shared/map/map-style";

type MapShellProps = {
  /** deck.gl layers, bottom first. */
  layers: Layer[];
  /** When this changes to a new box, the map moves to frame it. */
  fitTo: Bounds | null;
  /** Overlays positioned over the map (tooltips, legends). */
  children?: ReactNode;
};

const FIT_PADDING = 48;
const FIT_DURATION_MS = 1200;

export function MapShell({ layers, fitTo, children }: MapShellProps) {
  const mapRef = useRef<MapRef>(null);

  // Sync the external map camera with the latest bounds.
  useEffect(() => {
    if (!fitTo) return;
    mapRef.current?.fitBounds(fitTo, { padding: FIT_PADDING, duration: FIT_DURATION_MS });
  }, [fitTo]);

  return (
    <div className="relative size-full">
      <Map
        ref={mapRef}
        initialViewState={INITIAL_VIEW}
        mapStyle={OPENFREEMAP_STYLE}
        style={{ width: "100%", height: "100%" }}
      >
        <NavigationControl position="top-right" />
        <DeckOverlay layers={layers} />
      </Map>
      {children}
    </div>
  );
}
