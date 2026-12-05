import type {
  CanvasSource,
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMap } from "react-map-gl/maplibre";

import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import {
  AMBIENT_TIMING,
  ambientMode,
  currentAmbientFade,
  onAmbientFade,
  type AmbientFade,
  type AmbientMode,
} from "@/features/ambient-trucks/ambient-control";
import {
  INTERSTATES,
  randomSeed,
  TONES,
  type LonLat,
  type Tone,
} from "@/features/ambient-trucks/fleet";
import {
  createMicroTrips,
  FRAGMENT_PX,
  toLonLat,
  toWorld,
  type MicroTrips,
  type SpawnPath,
  type StepView,
  type World,
} from "@/features/ambient-trucks/micro-trips";
import {
  createPocketField,
  crossesPocket,
  type PocketField,
  type PocketFrame,
} from "@/features/ambient-trucks/pockets";
import {
  planObstacles,
  projectObstacles,
  safeRuns,
  stretchIsClear,
  type Obstacle,
  type Px,
} from "@/features/ambient-trucks/spawn-filter";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { usePlanStatus, useShownPlan } from "@/features/trip-form/plan-status";
import { useDraftOpen } from "@/features/trip-form/trip-store";

/** From this zoom the trips use the style's own motorways and trunk roads. */
const ROAD_ZOOM = 6;
const ROAD_CLASSES = ["motorway", "trunk"];
const TRIPS_SOURCE = "ambient-trips";
const FRAGMENT_LAYER = "ambient-trip-fragments";
const TRUCK_LAYER = "ambient-trip-trucks";
const POCKET_PREFIX = "ambient-pocket-";
const ICON_PREFIX = "ambient-truck-";
/** About 30 updates a second is smooth at continental zoom and halves the tiling work. */
const TRIPS_FRAME_MS = 33;
/** Pockets drift well under a pixel a second; four moves a second, eased by MapLibre, is plenty. */
const POCKETS_FRAME_MS = 250;
/** Quiet time after a scene change before the safe stretches are recomputed. */
const SETTLE_MS = 120;

const INTERSTATE_LINES: readonly (readonly LonLat[])[] = Object.values(INTERSTATES);

/** A top-down truck pointing north: a cab in `tone` ahead of a light trailer, at 2× pixels. */
function truckIcon(tone: Tone): ImageData {
  const ratio = 2;
  const width = 10 * ratio;
  const height = 24 * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  ctx.scale(ratio, ratio);
  ctx.lineWidth = 1;
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = tone;
  ctx.beginPath();
  ctx.roundRect(1, 8, 8, 15, 1.5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = tone;
  ctx.beginPath();
  ctx.roundRect(1.5, 1, 7, 6, 2);
  ctx.fill();
  return ctx.getImageData(0, 0, width, height);
}

/** A canvas holding one pocket's image, painted once. */
function pocketCanvas({ width, height, data }: PocketField["pockets"][number]["image"]) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
  return canvas;
}

type Coordinates = [[number, number], [number, number], [number, number], [number, number]];

const cornersOf = ({ corners }: PocketFrame): Coordinates => [
  [corners[0][0], corners[0][1]],
  [corners[1][0], corners[1][1]],
  [corners[2][0], corners[2][1]],
  [corners[3][0], corners[3][1]],
];

/** The first label layer, so the ambient layers draw under the place names. */
function firstSymbolLayer(map: MapLibreMap): string | undefined {
  return map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
}

const ROAD_FILTER: FilterSpecification = ["match", ["get", "class"], ROAD_CLASSES, true, false];

/** The motorways and trunk roads the style draws in view; none in a style without roads. */
function styleRoads(map: MapLibreMap): LonLat[][] {
  const layers = map
    .getStyle()
    .layers.filter(
      (layer) =>
        layer.type === "line" &&
        "source-layer" in layer &&
        layer["source-layer"] === "transportation",
    )
    .map((layer) => layer.id);
  if (layers.length === 0) return [];
  return map
    .queryRenderedFeatures({ layers, filter: ROAD_FILTER })
    .flatMap((feature): LonLat[][] => {
      const { geometry } = feature;
      if (geometry.type === "LineString")
        return [geometry.coordinates.map(([x, y]) => [x ?? 0, y ?? 0])];
      if (geometry.type === "MultiLineString")
        return geometry.coordinates.map((part) => part.map(([x, y]) => [x ?? 0, y ?? 0]));
      return [];
    });
}

/** A value fading between 0 and 1 on an ease, restartable from its current frame. */
function createFade(initial: number) {
  let from = initial;
  let to = initial;
  let start = 0;
  let duration = 0;
  let ease: (t: number) => number = (t) => t;
  const value = (now: number) => {
    if (duration <= 0 || now >= start + duration) return to;
    return from + (to - from) * ease(Math.max(0, (now - start) / duration));
  };
  return {
    value,
    target: () => to,
    to(target: number, now: number, ms: number, curve: (t: number) => number) {
      if (target === to) return;
      from = value(now);
      to = target;
      start = now;
      duration = ms;
      ease = curve;
    },
  };
}

type Scene = { mode: AmbientMode; obstacles: readonly Obstacle<LonLat>[] };
type Fleet = { kind: Exclude<AmbientMode, "off">; trips: MicroTrips };

/** One dataset attribute on the map container, written only when it changes. */
function setData(map: MapLibreMap, key: string, value: string | undefined) {
  const { dataset } = map.getContainer();
  if (dataset[key] === value) return;
  if (value === undefined) delete dataset[key];
  else dataset[key] = value;
}

/**
 * Adds the ambient sources and layers and drives them from one animation frame loop: the
 * micro-trips through a GeoJSON source, the pockets by moving their canvas sources. React
 * only sends scene changes. None of these layers has a pointer handler, so clicks and pins
 * fall through to the map exactly as without them.
 */
function runAmbient(map: MapLibreMap, { seed, still }: { seed: number; still: boolean }) {
  const timing = AMBIENT_TIMING;
  const motion = {
    fadeMs: timing.trip.fadeMs,
    ease: timing.trip.ease.fn,
    fragmentPx: FRAGMENT_PX,
    still,
  };
  const outMs = still ? timing.layer.out.reduced : timing.layer.out.duration;
  const before = firstSymbolLayer(map);

  // Pockets: each painted once into its own canvas source.
  const field = createPocketField({ seed, still });
  let pocketFrames = field.frame(performance.now() / 1000);
  for (const [i, { spec, image }] of field.pockets.entries()) {
    const id = `${POCKET_PREFIX}${spec.id}`;
    const frame = pocketFrames[i];
    if (!frame) continue;
    map.addSource(id, {
      type: "canvas",
      canvas: pocketCanvas(image),
      coordinates: cornersOf(frame),
      animate: false,
    });
    map.addLayer(
      {
        id,
        type: "raster",
        source: id,
        paint: {
          "raster-opacity": 0,
          "raster-opacity-transition": { duration: POCKETS_FRAME_MS, delay: 0 },
          "raster-resampling": "linear",
          "raster-fade-duration": 0,
        },
      },
      before,
    );
  }

  // Micro-trips: short fragments and a truck marker each.
  for (const tone of TONES) {
    const icon = `${ICON_PREFIX}${tone}`;
    if (!map.hasImage(icon)) map.addImage(icon, truckIcon(tone), { pixelRatio: 2 });
  }
  map.addSource(TRIPS_SOURCE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer(
    {
      id: FRAGMENT_LAYER,
      type: "line",
      source: TRIPS_SOURCE,
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "tone"],
        "line-width": 3,
        // The road behind reads as travelled; the road ahead is fainter.
        "line-opacity": ["*", ["get", "opacity"], ["match", ["get", "kind"], "behind", 0.55, 0.25]],
      },
    },
    before,
  );
  map.addLayer(
    {
      id: TRUCK_LAYER,
      type: "symbol",
      source: TRIPS_SOURCE,
      filter: ["==", ["get", "kind"], "truck"],
      layout: {
        "icon-image": ["concat", ICON_PREFIX, ["get", "tone"]],
        "icon-rotate": ["get", "bearing"],
        "icon-rotation-alignment": "map",
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-size": ["interpolate", ["linear"], ["zoom"], 3, 0.75, 6, 1],
      },
      paint: { "icon-opacity": ["get", "opacity"] },
    },
    before,
  );

  // The whole layer follows fadeAmbient; it starts hidden and fades to the last fade asked for.
  const layerFade = createFade(0);
  const fadeLayer = ({ to, durationMs }: AmbientFade, now: number) => {
    const ms = still && durationMs > 0 ? Math.min(durationMs, timing.layer.in.reduced) : durationMs;
    layerFade.to(to === "shown" ? 1 : 0, now, ms, timing.layer.in.ease.fn);
  };
  const initial = currentAmbientFade();
  fadeLayer(
    { to: initial.to, durationMs: still ? timing.layer.in.reduced : timing.layer.in.duration },
    performance.now(),
  );
  const unsubscribe = onAmbientFade((fade) => fadeLayer(fade, performance.now()));

  const pocketsFade = createFade(0);
  let scene: Scene = { mode: "off", obstacles: [] };
  let fleet: Fleet | null = null;
  let leaving: MicroTrips[] = [];
  let generation = 0;
  let paths: SpawnPath[] = [];
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const project = (p: LonLat): Px => {
    const q = map.project([p[0], p[1]]);
    return { x: q.x, y: q.y };
  };
  const unprojectWorld = (p: Px): World => {
    const q = map.unproject([p.x, p.y]);
    return toWorld([q.lng, q.lat]);
  };

  /** The clear stretches of road in view; in the static view, clear of the Trip plan too. */
  function recompute() {
    settleTimer = undefined;
    if (map.isMoving()) return; // moveend calls back
    const now = performance.now();
    const zoom = map.getZoom();
    const roads = zoom >= ROAD_ZOOM ? styleRoads(map) : INTERSTATE_LINES;
    const canvas = map.getCanvas();
    const obstacles = scene.mode === "static" ? projectObstacles(scene.obstacles, project) : [];
    const runs = safeRuns({
      roads: roads.map((road) => road.map(project)),
      obstacles,
      viewport: { width: canvas.clientWidth, height: canvas.clientHeight },
      minLengthPx: 2 * FRAGMENT_PX + 20,
    });
    paths = runs.map((run) => run.map(unprojectWorld));
    // A trip the camera or the Trip plan has moved too close leaves.
    if (fleet && scene.mode === "static") {
      const blocked = fleet.trips
        .remaining(now, zoom)
        .filter(
          ({ stretch }) =>
            !stretchIsClear({ stretch: stretch.map((p) => project(toLonLat(p))), obstacles }),
        )
        .map(({ id }) => id);
      fleet.trips.retire(blocked, now, outMs);
    }
  }

  const settle = () => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(recompute, SETTLE_MS);
  };
  map.on("moveend", settle);
  map.on("resize", settle);

  function setScene(next: Scene) {
    const now = performance.now();
    scene = next;
    const pocketsShown = next.mode === "idle";
    const pocketMs = still ? timing.layer.in.reduced : pocketsShown ? timing.pocket.fadeMs : outMs;
    pocketsFade.to(pocketsShown ? 1 : 0, now, pocketMs, timing.pocket.ease.fn);

    const kind = next.mode === "off" ? null : next.mode;
    if (fleet?.kind !== kind) {
      const old = fleet;
      if (old) {
        old.trips.drain(now, outMs);
        leaving.push(old.trips);
      }
      paths = [];
      generation++;
      fleet = kind
        ? {
            kind,
            trips: createMicroTrips({
              seed: seed + generation * 7919,
              config: timing[kind],
              motion,
              // Spawn once the leaving trips have gone.
              now: now + (old ? outMs : 0),
            }),
          }
        : null;
    }
    settle();
  }

  let frame = 0;
  let lastTrips = -Infinity;
  let lastPockets = -Infinity;
  let tripsKey = "";
  const pocketOpacity = new Map<number, number>();
  let pocketsPlaced = false;

  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    const layerOpacity = layerFade.value(now);
    const zoom = map.getZoom();

    // Pockets: move their corners and fade them, a few times a second.
    if (now - lastPockets >= POCKETS_FRAME_MS) {
      lastPockets = now;
      const shown = pocketsFade.value(now) * layerOpacity;
      pocketFrames = field.frame(now / 1000);
      for (const pocket of pocketFrames) {
        const id = `${POCKET_PREFIX}${pocket.id}`;
        if (!still || !pocketsPlaced)
          map.getSource<CanvasSource>(id)?.setCoordinates(cornersOf(pocket));
        const opacity = Math.round(pocket.opacity * shown * 1000) / 1000;
        if (pocketOpacity.get(pocket.id) !== opacity) {
          pocketOpacity.set(pocket.id, opacity);
          map.setPaintProperty(id, "raster-opacity", opacity);
        }
      }
      pocketsPlaced = true;
    }

    // Micro-trips: spawn while the layer is shown; leaving fleets only fade out.
    const view: StepView = {
      zoom,
      paths,
      prefers:
        scene.mode === "idle" ? (stretch) => crossesPocket(stretch, pocketFrames) : undefined,
    };
    if (fleet && layerFade.target() > 0) fleet.trips.step(now, view);
    for (const trips of leaving) trips.step(now, view);
    leaving = leaving.filter((trips) => trips.count() > 0);

    const fleets = fleet ? [fleet.trips, ...leaving] : leaving;
    const key = `${layerOpacity}|${zoom}|${fleets.map((trips) => trips.version()).join(",")}`;
    const due = still ? key !== tripsKey : now - lastTrips >= TRIPS_FRAME_MS;
    if (due) {
      lastTrips = now;
      tripsKey = key;
      map.getSource<GeoJSONSource>(TRIPS_SOURCE)?.setData({
        type: "FeatureCollection",
        features: fleets.flatMap((trips) => trips.features(now, zoom, layerOpacity)),
      });
    }

    // For tests: what the layer shows, or is fading to.
    const shown = layerFade.target() > 0;
    const count = shown && fleet ? fleet.trips.count() : 0;
    const pockets = shown && pocketsFade.target() > 0 ? field.pockets.length : 0;
    setData(map, "ambientTrucks", count > 0 ? "on" : undefined);
    setData(map, "ambientCount", String(count));
    setData(map, "ambientPockets", String(pockets));
  };
  setData(map, "ambientMotion", still ? "still" : "moving");
  frame = requestAnimationFrame(tick);

  return {
    setScene,
    stop() {
      cancelAnimationFrame(frame);
      clearTimeout(settleTimer);
      unsubscribe();
      map.off("moveend", settle);
      map.off("resize", settle);
      for (const key of ["ambientTrucks", "ambientCount", "ambientPockets", "ambientMotion"])
        setData(map, key, undefined);
      // The map may already be gone (unmount) or mid style swap.
      if (!map.style) return;
      const layers = [
        TRUCK_LAYER,
        FRAGMENT_LAYER,
        ...field.pockets.map((p) => `${POCKET_PREFIX}${p.spec.id}`),
      ];
      for (const id of layers) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
      }
      if (map.getSource(TRIPS_SOURCE)) map.removeSource(TRIPS_SOURCE);
      for (const tone of TONES) {
        if (map.hasImage(`${ICON_PREFIX}${tone}`)) map.removeImage(`${ICON_PREFIX}${tone}`);
      }
    },
  };
}

type AmbientEngine = ReturnType<typeof runAmbient>;

/**
 * Rendered inside `<Map>` at all times (ticket 03 mounts it). Quiet micro-trips and drifting
 * weather pockets while the landing or the Trip editor is idle, at most three trips beside
 * a static Trip plan, nothing while planning or in playback. `seed` makes the fleet and the
 * pockets repeatable; each page load picks one by default.
 */
export function AmbientTrucks({ seed }: { seed?: number }) {
  const map = useMap().current?.getMap();
  const still = usePrefersReducedMotion();
  const [fleetSeed] = useState(() => seed ?? randomSeed());

  const status = usePlanStatus();
  const plan = useShownPlan();
  const draftOpen = useDraftOpen();
  const phase = usePlaybackStore((s) => s.phase);
  const mode = ambientMode({ status, planShown: plan !== undefined, draftOpen, phase });
  // The Trip truck stands at the Slider hour; read it only beside a static plan, so playback
  // (which moves the hour every frame) never re-renders this component.
  const hour = usePlaybackStore((s) => (mode === "static" ? s.hour : 0));
  const obstacles = useMemo(
    () => (mode === "static" && plan ? planObstacles(plan, hour) : []),
    [mode, plan, hour],
  );

  const scene = useRef<Scene>({ mode, obstacles });
  const engine = useRef<AmbientEngine | null>(null);

  useEffect(() => {
    scene.current = { mode, obstacles };
    engine.current?.setScene(scene.current);
  }, [mode, obstacles]);

  useEffect(() => {
    if (!map) return;
    let running: AmbientEngine | null = null;
    const start = () => {
      running = runAmbient(map, { seed: fleetSeed, still });
      running.setScene(scene.current);
      engine.current = running;
    };
    if (map.isStyleLoaded()) start();
    else map.once("idle", start);
    return () => {
      map.off("idle", start);
      running?.stop();
      engine.current = null;
    };
  }, [map, still, fleetSeed]);

  return null;
}
