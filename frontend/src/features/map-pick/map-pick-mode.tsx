import type { MapMouseEvent, Map as MaplibreMap } from "maplibre-gl";
import { useCallback, useEffect, useEffectEvent } from "react";
import { AnimatePresence } from "motion/react";
import { useMap } from "react-map-gl/maplibre";

import { apiGet } from "@/shared/api/client";
import type { LonLat, Place } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { boundsOf } from "@/shared/map/bounds";
import { useMapCamera, type MapCamera } from "@/shared/map/map-camera";
import { createSequenceController } from "@/shared/motion/sequence";
import { useVeil } from "@/shared/motion/veil";
import { EndpointPins, SnapGuide } from "@/features/map-pick/endpoint-pins";
import { lookupErrorMessage } from "@/features/map-pick/lookup-error";
import { PickingPill } from "@/features/map-pick/picking-pill";
import {
  CONFIRM_PIN,
  START_PICKING,
  cameraMotion,
  stepOf,
} from "@/features/map-pick/pick-sequences";
import {
  backToTrip,
  formatCoordinate,
  oppositeOf,
  pickAt,
  usePickStore,
  type PickField,
} from "@/features/map-pick/pick-store";
import { PinConfirmation } from "@/features/map-pick/pin-confirmation";
import {
  ROAD_SOURCE_LAYER,
  SNAP_MAX_PX,
  nearestRoadPoint,
  type RoadPoint,
} from "@/features/map-pick/road-snap";
import { nextIncompleteField, useEditorStore } from "@/features/trip-editor/editor-store";
import { editTrip, useTripStore } from "@/features/trip-form/trip-store";

/** A moderate regional zoom: a state or two across, never street level. */
const REGIONAL_ZOOM = 6;
/** Where a current-location fix is shown: a town and its main roads. */
const LOCATION_ZOOM = 11;
/** A snap closer than this is the pin itself (just snapped): nothing to offer. */
const MIN_SNAP_M = 1;

/**
 * Endpoint picking on the map, rendered inside `<Map>`: the endpoint pins, the snap guide,
 * the pin's confirmation and, during a session, the picking pill and the map's click
 * handling. Clicks, drags and snaps use coordinates only; confirming sends one reverse
 * lookup. Nothing here ever plans.
 */
export function MapPickMode() {
  const field = usePickStore((s) => s.field);
  const ended = usePickStore((s) => s.ended);
  const confirm = useConfirmPin();
  return (
    <>
      <EndpointPins onConfirm={confirm} />
      <SnapGuide />
      <PinConfirmation onConfirm={confirm} />
      {field ? <Picking key={field} field={field} /> : null}
      {/* The pill morphs out of the editor and back into it (pick-sequences). */}
      <AnimatePresence custom={ended}>
        {field ? (
          <PickingPill key={field} field={field} onConfirm={confirm} onBack={backToTrip} />
        ) : null}
      </AnimatePresence>
    </>
  );
}

/** The `transportation` layers the base map has drawn, or none (a blank style). */
function roadLayerIds(map: MaplibreMap): string[] {
  return (map.getStyle()?.layers ?? []).flatMap((layer) =>
    "source-layer" in layer && layer["source-layer"] === ROAD_SOURCE_LAYER ? [layer.id] : [],
  );
}

/**
 * The road point to offer for `pin`, from rendered features near it only: no tile is
 * fetched and no API called. Null without loaded road geometry.
 */
function loadedRoadPoint(map: MaplibreMap, pin: LonLat): RoadPoint | null {
  const layers = roadLayerIds(map);
  if (layers.length === 0) return null;
  const at = map.project(pin);
  const roads = map.queryRenderedFeatures(
    [
      [at.x - SNAP_MAX_PX, at.y - SNAP_MAX_PX],
      [at.x + SNAP_MAX_PX, at.y + SNAP_MAX_PX],
    ],
    { layers },
  );
  const point = nearestRoadPoint(pin, roads, (position) => {
    const { x, y } = map.project(position);
    return { x, y };
  });
  return point && point.distanceM >= MIN_SNAP_M ? point : null;
}

/** True for a click on a marker (a pin, its confirmation), which is not a map click. */
function onMarker(event: MapMouseEvent): boolean {
  const target = event.originalEvent.target;
  return target instanceof Element && target.closest(".maplibregl-marker") !== null;
}

/** A session's map side: the veil and camera at the start, map clicks, Escape, the snap. */
function Picking({ field }: { field: PickField }) {
  const map = useMap().current?.getMap();
  const camera = useMapCamera();
  const { hide: hideVeil } = useVeil();

  const findSnap = useEffectEvent(() => {
    const { pin, dragging, lastMove } = usePickStore.getState();
    if (!map || !pin || dragging || lastMove === "snap") return;
    usePickStore.getState().setSnap(loadedRoadPoint(map, pin));
  });

  // The session starts: the veil lifts and the camera eases toward the fixed endpoint (or
  // a location fix). A user pan or zoom stops the ease (MapLibre).
  const begin = useEffectEvent(() => {
    hideVeil({ durationMs: stepOf(START_PICKING, "veil").duration });
    const motion = cameraMotion(stepOf(START_PICKING, "camera"));
    const { pin, source } = usePickStore.getState();
    const opposite = useTripStore.getState().draft?.[oppositeOf(field)] ?? null;
    if (pin && source.kind === "location") {
      void camera.easeTo({ center: pin, zoom: LOCATION_ZOOM, ...motion });
    } else if (opposite) {
      void camera.easeTo({ center: [opposite.lon, opposite.lat], zoom: REGIONAL_ZOOM, ...motion });
    }
  });

  useEffect(() => {
    begin();
  }, []);

  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    container.classList.add("map-picking");
    // MapLibre fires `click` only for a press without a drag, so panning still works.
    const onClick = (e: MapMouseEvent) => {
      if (onMarker(e) || usePickStore.getState().confirming) return;
      pickAt(map, [e.lngLat.lng, e.lngLat.lat], "click");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || usePickStore.getState().confirming) return;
      e.preventDefault();
      backToTrip();
    };
    const onIdle = () => findSnap();
    map.on("click", onClick);
    map.on("idle", onIdle);
    document.addEventListener("keydown", onKey);
    const unsubscribe = usePickStore.subscribe((now, before) => {
      if (now.pin !== before.pin || now.dragging !== before.dragging) findSnap();
    });
    findSnap();
    return () => {
      container.classList.remove("map-picking");
      map.off("click", onClick);
      map.off("idle", onIdle);
      document.removeEventListener("keydown", onKey);
      unsubscribe();
    };
  }, [map]);

  return null;
}

/** A confirmed pin's label until its reverse lookup names the place. */
function pinLabel(pin: LonLat): string {
  return `Pin at ${formatCoordinate(pin)}`;
}

/**
 * Names a confirmed pin with one reverse lookup. The label becomes "Near {place}" only if
 * the endpoint is still that pin; the coordinate never moves. A failure keeps the
 * coordinate and, unless the lookup has nothing to say, leaves a note under the field.
 */
async function nameConfirmedPin(field: PickField, place: Place): Promise<void> {
  try {
    const found = await apiGet("/api/geocode/reverse", {
      lat: place.lat.toFixed(5),
      lon: place.lon.toFixed(5),
    });
    if (useTripStore.getState().draft?.[field] !== place) return;
    editTrip({ [field]: { ...place, label: `Near ${found.label}` } });
  } catch (error) {
    if (useTripStore.getState().draft?.[field] !== place) return;
    const message = lookupErrorMessage(error);
    if (message === null) return;
    useEditorStore.getState().setPlaceNote({ field, lat: place.lat, lon: place.lon, message });
  }
}

/** Frames the endpoints: both with padding, or the one point at a regional zoom. */
function frameEndpoints(camera: MapCamera): Promise<void> {
  const draft = useTripStore.getState().draft;
  const motion = cameraMotion(stepOf(CONFIRM_PIN, "camera"));
  const places = [draft?.origin, draft?.destination].filter((p): p is Place => !!p);
  const bounds = places.length === 2 ? boundsOf(places.map((p): LonLat => [p.lon, p.lat])) : null;
  if (bounds) return camera.fitBounds(bounds, { padding: camera.pads().idle, ...motion });
  const only = places[0];
  if (!only) return Promise.resolve();
  return camera.easeTo({ center: [only.lon, only.lat], zoom: REGIONAL_ZOOM, ...motion });
}

/** Ends the session and returns to the editor on the next incomplete field. */
function returnToEditor(): void {
  usePickStore.getState().stop("confirm");
  const draft = useTripStore.getState().draft;
  if (draft) useEditorStore.getState().highlight(nextIncompleteField(draft));
}

/**
 * **Set as origin** / **Set as destination** (pill, pin confirmation, Enter on the pin):
 * commits the provisional coordinate to the editor draft, starts exactly one reverse
 * lookup, frames the endpoints and, at 60 percent of that move, returns to the editor.
 */
function useConfirmPin(): () => void {
  const camera = useMapCamera();
  const reducedMotion = usePrefersReducedMotion();

  return useCallback(() => {
    const { field, pin, confirming } = usePickStore.getState();
    if (!field || !pin || confirming) return;
    const place: Place = { label: pinLabel(pin), lat: pin[1], lon: pin[0] };
    usePickStore.getState().confirm();
    useEditorStore.getState().setPlaceNote(null);
    editTrip({ [field]: place });
    useEditorStore.getState().clearSearch(field);
    void nameConfirmedPin(field, place);
    void frameEndpoints(camera);

    let returned = false;
    const controller = createSequenceController({
      sequence: CONFIRM_PIN,
      reducedMotion,
      onFrame: (frame) => {
        const editor = frame.find((step) => step.target === "editor");
        if (returned || !editor || editor.progress <= 0) return;
        returned = true;
        returnToEditor();
      },
    });
    if (reducedMotion) controller.skipToEnd();
    else void controller.play();
  }, [camera, reducedMotion]);
}
