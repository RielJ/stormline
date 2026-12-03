import type { Map as MaplibreMap } from "maplibre-gl";
import { createContext, useContext } from "react";

import type { LonLat } from "@/shared/api/types";
import type { Bounds } from "@/shared/map/bounds";

/** Pixels kept clear on every side, or on each side separately. */
export type CameraPadding = number | { top: number; right: number; bottom: number; left: number };

/** How the camera moves: margins, tilt, rotation and length of the move. */
export type CameraMotion = {
  padding?: CameraPadding;
  /** Tilt in degrees, 0 looking straight down. */
  pitch?: number;
  /** Rotation in degrees, 0 with north up. */
  bearing?: number;
  /** Length of the move in milliseconds; 0 jumps. Ignored by `jumpTo`. */
  duration?: number;
};

/** Where the camera goes. Options left out keep their current value. */
export type CameraTarget = CameraMotion & { center?: LonLat; zoom?: number };

/**
 * The map camera, for components rendered inside MapShell (ticket 12's Drive and Play
 * all). Every move resolves when it ends, including when another move or the user
 * interrupts it. MapLibre jumps instead of animating when the system asks for reduced
 * motion.
 */
export type MapCamera = {
  /** Zoom out, pan and zoom in along an arc. */
  flyTo: (target: CameraTarget) => Promise<void>;
  /** Animate straight to the target. */
  easeTo: (target: CameraTarget) => Promise<void>;
  /** Move at once, without animation. */
  jumpTo: (target: CameraTarget) => Promise<void>;
  /** Frame a box. */
  fitBounds: (bounds: Bounds, motion?: CameraMotion & { maxZoom?: number }) => Promise<void>;
  /** The box MapShell frames for the current Trip plan (its `fitTo`), or null before one. */
  overview: Bounds | null;
};

type Padding = { top: number; right: number; bottom: number; left: number };

type MaplibreCamera = {
  center?: LonLat;
  zoom?: number;
  pitch?: number;
  bearing?: number;
  padding?: Padding;
  duration?: number;
  maxZoom?: number;
};

function toPadding(padding: CameraPadding): Padding {
  return typeof padding === "number"
    ? { top: padding, right: padding, bottom: padding, left: padding }
    : padding;
}

/**
 * MapLibre treats a key that is present but undefined as a value (`'zoom' in options`
 * sets zoom to NaN), so copy only the options that are set.
 */
function maplibreCamera(
  target: CameraTarget & { maxZoom?: number },
  { withDuration }: { withDuration: boolean },
): MaplibreCamera {
  const options: MaplibreCamera = {};
  if (target.center !== undefined) options.center = target.center;
  if (target.zoom !== undefined) options.zoom = target.zoom;
  if (target.pitch !== undefined) options.pitch = target.pitch;
  if (target.bearing !== undefined) options.bearing = target.bearing;
  if (target.padding !== undefined) options.padding = toPadding(target.padding);
  if (target.maxZoom !== undefined) options.maxZoom = target.maxZoom;
  if (withDuration && target.duration !== undefined) options.duration = target.duration;
  return options;
}

let lastMoveId = 0;

/**
 * Start a move and resolve when that move's `moveend` fires. Each move is tagged through
 * MapLibre's event data, so the `moveend` of a move it interrupts does not resolve it.
 */
function moveAndWait(
  map: MaplibreMap | null,
  move: (map: MaplibreMap, eventData: { cameraMoveId: number }) => void,
): Promise<void> {
  if (!map) return Promise.resolve();
  lastMoveId += 1;
  const cameraMoveId = lastMoveId;
  return new Promise((resolve) => {
    const onMoveEnd = (event: object) => {
      if (!("cameraMoveId" in event) || event.cameraMoveId !== cameraMoveId) return;
      map.off("moveend", onMoveEnd);
      resolve();
    };
    map.on("moveend", onMoveEnd);
    move(map, { cameraMoveId });
  });
}

/** A MapCamera over `map`; before the map has loaded (null) every move resolves at once. */
export function createMapCamera(map: MaplibreMap | null, overview: Bounds | null): MapCamera {
  return {
    flyTo: (target) =>
      moveAndWait(map, (loaded, eventData) =>
        loaded.flyTo(maplibreCamera(target, { withDuration: true }), eventData),
      ),
    easeTo: (target) =>
      moveAndWait(map, (loaded, eventData) =>
        loaded.easeTo(maplibreCamera(target, { withDuration: true }), eventData),
      ),
    jumpTo: (target) =>
      moveAndWait(map, (loaded, eventData) =>
        loaded.jumpTo(maplibreCamera(target, { withDuration: false }), eventData),
      ),
    fitBounds: (bounds, motion = {}) =>
      moveAndWait(map, (loaded, eventData) =>
        loaded.fitBounds(bounds, maplibreCamera(motion, { withDuration: true }), eventData),
      ),
    overview,
  };
}

export const MapCameraContext = createContext<MapCamera | null>(null);

/** The camera of the enclosing MapShell. Only components rendered inside it may call this. */
export function useMapCamera(): MapCamera {
  const camera = useContext(MapCameraContext);
  if (!camera) throw new Error("useMapCamera must be used inside MapShell");
  return camera;
}
