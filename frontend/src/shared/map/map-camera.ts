import type { Map as MaplibreMap } from "maplibre-gl";
import { createContext, useContext } from "react";

import type { LonLat } from "@/shared/api/types";
import type { Bounds } from "@/shared/map/bounds";
import { cameraPads, fitPadding, type CameraPads } from "@/shared/layout/layout-metrics";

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
  /**
   * The move's curve, an `EASES[name].fn` from `shared/motion/easing`. MapLibre's default
   * when left out. Ignored by `jumpTo`.
   */
  easing?: (t: number) => number;
};

/** Where the camera goes. Options left out keep their current value. */
export type CameraTarget = CameraMotion & { center?: LonLat; zoom?: number };

/** Where the camera is now: everything a later move needs to come back to it. */
export type CameraView = {
  center: LonLat;
  zoom: number;
  pitch: number;
  bearing: number;
  padding: { top: number; right: number; bottom: number; left: number };
};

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
  /** The camera as it is now, or null before the map has loaded. Read-only. */
  view: () => CameraView | null;
  /**
   * The paddings that keep the layout's cards, dock and status pill clear, for the window
   * and map as they are now. The idle and cine pads are shrunk to fit a narrow map.
   */
  pads: () => CameraPads;
};

type Padding = { top: number; right: number; bottom: number; left: number };

type MaplibreCamera = {
  center?: LonLat;
  zoom?: number;
  pitch?: number;
  bearing?: number;
  padding?: Padding;
  duration?: number;
  easing?: (t: number) => number;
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
  { animated }: { animated: boolean },
): MaplibreCamera {
  const options: MaplibreCamera = {};
  if (target.center !== undefined) options.center = target.center;
  if (target.zoom !== undefined) options.zoom = target.zoom;
  if (target.pitch !== undefined) options.pitch = target.pitch;
  if (target.bearing !== undefined) options.bearing = target.bearing;
  if (target.padding !== undefined) options.padding = toPadding(target.padding);
  if (target.maxZoom !== undefined) options.maxZoom = target.maxZoom;
  if (animated && target.duration !== undefined) options.duration = target.duration;
  if (animated && target.easing !== undefined) options.easing = target.easing;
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

/** The layout pads for the current window, the idle and cine ones fitted to `map`. */
export function layoutPads(map: MaplibreMap | null): CameraPads {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const container = map?.getContainer();
  const size = container
    ? { width: container.clientWidth, height: container.clientHeight }
    : viewport;
  const pads = cameraPads(viewport);
  return {
    ...pads,
    idle: fitPadding(pads.idle, size),
    cine: fitPadding(pads.cine, size),
  };
}

/** A MapCamera over `map`; before the map has loaded (null) every move resolves at once. */
export function createMapCamera(map: MaplibreMap | null, overview: Bounds | null): MapCamera {
  return {
    flyTo: (target) =>
      moveAndWait(map, (loaded, eventData) =>
        loaded.flyTo(maplibreCamera(target, { animated: true }), eventData),
      ),
    easeTo: (target) =>
      moveAndWait(map, (loaded, eventData) =>
        loaded.easeTo(maplibreCamera(target, { animated: true }), eventData),
      ),
    jumpTo: (target) =>
      moveAndWait(map, (loaded, eventData) =>
        loaded.jumpTo(maplibreCamera(target, { animated: false }), eventData),
      ),
    fitBounds: (bounds, motion = {}) =>
      moveAndWait(map, (loaded, eventData) =>
        loaded.fitBounds(bounds, maplibreCamera(motion, { animated: true }), eventData),
      ),
    overview,
    view: () => {
      if (!map) return null;
      const center = map.getCenter();
      const { top = 0, right = 0, bottom = 0, left = 0 } = map.getPadding();
      return {
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
        padding: { top, right, bottom, left },
      };
    },
    pads: () => layoutPads(map),
  };
}

export const MapCameraContext = createContext<MapCamera | null>(null);

/** The camera of the enclosing MapShell. Only components rendered inside it may call this. */
export function useMapCamera(): MapCamera {
  const camera = useContext(MapCameraContext);
  if (!camera) throw new Error("useMapCamera must be used inside MapShell");
  return camera;
}
