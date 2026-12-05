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
import { createCameraSettle, REFILL_MS, RETIRE_MS } from "@/features/ambient-trucks/camera-settle";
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
  type PocketFrame,
  type PocketImage,
  type WaterCheck,
} from "@/features/ambient-trucks/pockets";
import {
  planObstacles,
  projectObstacles,
  safeRuns,
  stretchIsClear,
  type Obstacle,
  type Px,
} from "@/features/ambient-trucks/spawn-filter";
import { landRuns, syntheticRoads, totalLength } from "@/features/ambient-trucks/synthetic-roads";
import type { ZoneBounds } from "@/features/heatmap/risk-zones";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { usePlanStatus, useShownPlan } from "@/features/trip-form/plan-status";
import { useDraftOpen } from "@/features/trip-form/trip-store";

/**
 * From this zoom the trips use only the style's own roads, which it draws plainly. Below it
 * they also use the US Interstates and, where those and the style's few roads leave the view
 * bare (outside the US), made-up curves over land.
 */
const ROAD_ZOOM = 6;
const ROAD_CLASSES = ["motorway", "trunk"];
/** Lesser roads, used only when the motorways and trunk roads in view are too few. */
const FALLBACK_CLASSES = ["motorway", "trunk", "primary"];
/** Fewer clear road pixels than this many viewport widths and the view counts as bare. */
const BARE_WIDTHS = 3;
/** Retry a recompute this long after one made while tiles were still loading, a few times. */
const TILES_RETRY_MS = 600;
const TILES_RETRIES = 5;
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
const SCENE_SETTLE_MS = 120;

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

/** Copies a pocket's image (painted at its restart) into its canvas, resizing it to fit. */
function drawPocket(canvas: HTMLCanvasElement, { width, height, data }: PocketImage) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
}

/**
 * Makes the map upload a changed canvas once: a canvas source with `animate: false` re-reads
 * its canvas only while playing (or when its size changes).
 */
function uploadCanvas(source: CanvasSource) {
  source.play();
  requestAnimationFrame(() => requestAnimationFrame(() => source.pause()));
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

const roadFilter = (classes: string[]): FilterSpecification => [
  "match",
  ["get", "class"],
  classes,
  true,
  false,
];

/** Pockets keep this far (CSS px) from an element they avoid, for their soft rim. */
const AVOID_PAD_PX = 12;

/**
 * The on-screen boxes of every element marked `data-ambient-avoid` (the landing hero's
 * text), as [west, south, east, north] on `map`. Empty once the landing is gone.
 */
function avoidBounds(map: MapLibreMap): ZoneBounds[] {
  const canvas = map.getCanvas().getBoundingClientRect();
  return [...document.querySelectorAll("[data-ambient-avoid]")].flatMap((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return [];
    const left = r.left - canvas.left - AVOID_PAD_PX;
    const top = r.top - canvas.top - AVOID_PAD_PX;
    const right = r.right - canvas.left + AVOID_PAD_PX;
    const bottom = r.bottom - canvas.top + AVOID_PAD_PX;
    const nw = map.unproject([left, top]);
    const se = map.unproject([right, bottom]);
    return [[nw.lng, se.lat, se.lng, nw.lat] satisfies ZoneBounds];
  });
}

/** The visible map as [west, south, east, north]. */
function viewBounds(map: MapLibreMap): ZoneBounds {
  const b = map.getBounds();
  return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
}

/** True when any point of a screen-space stretch is inside a `width` × `height` canvas. */
function onScreen(stretch: readonly Px[], width: number, height: number): boolean {
  return stretch.some(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height);
}

/**
 * Where the style draws water at [lon, lat], for placing pockets: undefined while tiles are
 * still loading, and null off screen, where a pocket's tint can't be seen.
 * `rendered` is false until the map has drawn a frame since the camera last moved: before
 * that the view's tiles are not even requested, so `areTilesLoaded` would answer true early.
 */
function waterCheck(map: MapLibreMap, rendered: () => boolean): WaterCheck {
  const at = waterAt(map);
  return (lon, lat) => {
    const p = map.project([lon, lat]);
    const { clientWidth: width, clientHeight: height } = map.getCanvas();
    if (p.x < 0 || p.y < 0 || p.x > width || p.y > height) return null;
    if (!rendered() || !map.areTilesLoaded()) return undefined;
    return at(p);
  };
}

/** True where the style draws water at a screen point; never in a style without water. */
function waterAt(map: MapLibreMap): (p: Px) => boolean {
  const layers = map
    .getStyle()
    .layers.filter(
      (layer) =>
        layer.type === "fill" && "source-layer" in layer && layer["source-layer"] === "water",
    )
    .map((layer) => layer.id);
  if (layers.length === 0) return () => false;
  return (p) => map.queryRenderedFeatures([p.x, p.y], { layers }).length > 0;
}

/** The roads of `classes` the style draws in view; none in a style without roads. */
function styleRoads(map: MapLibreMap, classes: string[] = ROAD_CLASSES): LonLat[][] {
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
    .queryRenderedFeatures({ layers, filter: roadFilter(classes) })
    .flatMap((feature): LonLat[][] => {
      const { geometry } = feature;
      if (geometry.type === "LineString")
        return [geometry.coordinates.map(([x, y]) => [x ?? 0, y ?? 0])];
      if (geometry.type === "MultiLineString")
        return geometry.coordinates.map((part) => part.map(([x, y]) => [x ?? 0, y ?? 0]));
      return [];
    });
}

/**
 * The stretches of road in view a micro-trip may drive (screen pixels), clear of
 * `obstacles`: the style's motorways and trunk roads; below ROAD_ZOOM also the Interstates,
 * plus made-up curves over land when those leave the view bare; from ROAD_ZOOM primary roads
 * too when the bigger ones are few.
 */
function clearRoads(
  map: MapLibreMap,
  { obstacles, project, seed }: { obstacles: Obstacle[]; project: (p: LonLat) => Px; seed: number },
): Px[][] {
  const canvas = map.getCanvas();
  const viewport = { width: canvas.clientWidth, height: canvas.clientHeight };
  const clear = (roads: readonly (readonly Px[])[]) =>
    safeRuns({ roads, obstacles, viewport, minLengthPx: 2 * FRAGMENT_PX + 20 });
  const bare = (runs: readonly (readonly Px[])[]) =>
    totalLength(runs) < BARE_WIDTHS * viewport.width;

  const low = map.getZoom() < ROAD_ZOOM;
  const real = [...styleRoads(map), ...(low ? INTERSTATE_LINES : [])];
  const runs = clear(real.map((road) => road.map(project)));
  if (!bare(runs)) return runs;
  if (!low) return clear(styleRoads(map, FALLBACK_CLASSES).map((road) => road.map(project)));
  const isWater = waterAt(map);
  const made = syntheticRoads({ seed, viewport }).flatMap((road) => landRuns(road, isWater));
  return [...runs, ...clear(made)];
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

  // Pockets: each painted once per cycle (never per frame) into its own canvas source.
  const field = createPocketField({ seed, still });
  // Whether the map has drawn (and so requested this view's tiles) since the camera moved.
  let rendered = false;
  const onRender = () => {
    rendered = true;
  };
  // Ambient decisions wait until the camera has been still for SETTLE_MS.
  const camera = createCameraSettle();
  const onMoveStart = () => {
    rendered = false;
    camera.moved(performance.now());
  };
  const onCameraMove = () => camera.moved(performance.now());
  map.on("render", onRender);
  map.on("movestart", onMoveStart);
  map.on("move", onCameraMove);
  map.on("resize", onCameraMove);
  const isWater = waterCheck(map, () => rendered);
  /** Bumped when the camera settles, so placed pockets are checked for water again. */
  let waterVersion = 0;
  const pocketOptions = () => ({ avoid: avoidBounds(map), isWater, waterVersion });
  let pocketFrames = field.frame(performance.now() / 1000, viewBounds(map), pocketOptions());
  /** The image last copied into each pocket's canvas. */
  const drawn = new Map<number, PocketImage>();
  for (const [i, { spec }] of field.pockets.entries()) {
    const id = `${POCKET_PREFIX}${spec.id}`;
    const frame = pocketFrames[i];
    if (!frame) continue;
    // A pocket waiting for a place on land starts with a 1 px canvas, drawn on its first image.
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    if (frame.image) {
      drawPocket(canvas, frame.image);
      drawn.set(spec.id, frame.image);
    }
    map.addSource(id, {
      type: "canvas",
      canvas,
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
  /** The camera is still moving: ambient decisions are frozen. */
  let moving = false;
  /** Changes every recompute, so made-up roads differ from one view to the next. */
  let roadSeed = seed;
  let retries = 0;

  const project = (p: LonLat): Px => {
    const q = map.project([p[0], p[1]]);
    return { x: q.x, y: q.y };
  };
  const unprojectWorld = (p: Px): World => {
    const q = map.unproject([p.x, p.y]);
    return toWorld([q.lng, q.lat]);
  };

  /** The clear stretches of road in view; in the static view, clear of the Trip plan too. */
  function recompute(burst = false) {
    settleTimer = undefined;
    if (map.isMoving()) {
      camera.moved(performance.now()); // the next settle calls back
      return;
    }
    // Until the tiles are in, the roads and the water are not known yet: look again soon.
    if (!map.areTilesLoaded() && retries < TILES_RETRIES) {
      retries++;
      settleTimer = setTimeout(() => recompute(burst), TILES_RETRY_MS);
    }
    const now = performance.now();
    const zoom = map.getZoom();
    const obstacles = scene.mode === "static" ? projectObstacles(scene.obstacles, project) : [];
    roadSeed = (roadSeed + 0x9e3779b9) >>> 0;
    const runs = clearRoads(map, { obstacles, project, seed: roadSeed });
    paths = runs.map((run) => run.map(unprojectWorld));
    // A trip the camera has left behind, or the Trip plan has moved too close, leaves, so
    // the trips in the new view can spawn.
    if (fleet) {
      const canvas = map.getCanvas();
      const blocked = fleet.trips
        .remaining(now, zoom)
        .filter(({ stretch }) => {
          const px = stretch.map((p) => project(toLonLat(p)));
          return (
            !onScreen(px, canvas.clientWidth, canvas.clientHeight) ||
            !stretchIsClear({ stretch: px, obstacles })
          );
        })
        .map(({ id }) => id);
      fleet.trips.retire(blocked, now, still ? outMs : RETIRE_MS);
      // Refill the new view in a short burst, then the usual respawn cadence resumes.
      if (burst && paths.length > 0) fleet.trips.refill(now, REFILL_MS);
    }
  }

  /** A scene change: look at the roads again soon. */
  const settle = () => {
    clearTimeout(settleTimer);
    retries = 0;
    waterVersion++;
    settleTimer = setTimeout(recompute, SCENE_SETTLE_MS);
  };

  /**
   * The camera has been still: one refresh. Pockets out of view, over water or under the hero
   * place again on their next frame (the water version is new); trips offscreen retire and the
   * view refills.
   */
  function refreshView() {
    clearTimeout(settleTimer);
    retries = 0;
    waterVersion++;
    recompute(true);
  }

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
  const pocketCorners = new Map<number, string>();

  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    const layerOpacity = layerFade.value(now);
    const zoom = map.getZoom();

    moving = camera.moving(now);
    if (camera.settled(now)) refreshView();

    // Pockets: move their corners and fade them, a few times a second. While the camera moves
    // they keep their placement (and ask for no water); they decide again once it settles.
    if (now - lastPockets >= POCKETS_FRAME_MS) {
      lastPockets = now;
      const shown = pocketsFade.value(now) * layerOpacity;
      pocketFrames = field.frame(now / 1000, viewBounds(map), {
        ...pocketOptions(),
        frozen: moving,
      });
      for (const pocket of pocketFrames) {
        const id = `${POCKET_PREFIX}${pocket.id}`;
        // A new image only at a restart: copy it into the canvas and have the map upload it.
        if (pocket.image && drawn.get(pocket.id) !== pocket.image) {
          const source = map.getSource<CanvasSource>(id);
          drawn.set(pocket.id, pocket.image);
          if (source) {
            drawPocket(source.getCanvas(), pocket.image);
            uploadCanvas(source);
          }
        }
        // Still pockets only move when the camera leaves them behind.
        const corners = pocket.corners.flat().join(",");
        if (pocketCorners.get(pocket.id) !== corners) {
          pocketCorners.set(pocket.id, corners);
          map.getSource<CanvasSource>(id)?.setCoordinates(cornersOf(pocket));
        }
        const opacity = Math.round(pocket.opacity * shown * 1000) / 1000;
        if (pocketOpacity.get(pocket.id) !== opacity) {
          pocketOpacity.set(pocket.id, opacity);
          map.setPaintProperty(id, "raster-opacity", opacity);
        }
      }
    }

    // Micro-trips: spawn while the layer is shown; leaving fleets only fade out.
    const view: StepView = {
      zoom,
      paths,
      paused: moving,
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
    const pockets =
      shown && pocketsFade.target() > 0 ? pocketFrames.filter((p) => p.shown).length : 0;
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
      map.off("render", onRender);
      map.off("movestart", onMoveStart);
      map.off("move", onCameraMove);
      map.off("resize", onCameraMove);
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
