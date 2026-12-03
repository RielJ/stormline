import type { Layer } from "@deck.gl/core";
import { TripsLayer } from "@deck.gl/geo-layers";
import { IconLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import { useMemo } from "react";

import type { LonLat, PlanResponse, PlanRoute } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { checkpointAtMile } from "@/features/playback/route-events";
import { drivenTrail, headingAt, tripPath, truckAt } from "@/features/playback/truck-at";
import { RISK_STYLES } from "@/features/risk/risk-style";

type Rgba = [number, number, number, number];

const NO_LAYERS: Layer[] = [];
const WHITE: Rgba = [255, 255, 255, 255];
/** Route colours, as in routes/route-layer.ts: the Recommended route blue, others slate. */
const RECOMMENDED_RGB = "37,99,235";
const ALTERNATIVE_RGB = "100,116,139";
const RECOMMENDED: Rgba = [37, 99, 235, 255];
const ALTERNATIVE: Rgba = [100, 116, 139, 255];

/** Hours of driving the idle and Play-all trail shows behind each truck, fading out. */
const TRAIL_HOURS = 6;
const TRUCK_PX = 36;
const PULSE_MS = 1200;

/** A disc with a white rim and a white arrowhead pointing north (the prototype's truck). */
function truckIconUrl(rgb: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72">` +
    `<circle cx="36" cy="36" r="26" fill="rgb(${rgb})" stroke="white" stroke-width="6"/>` +
    `<path d="M36 16 50 48 36 40 22 48z" fill="white"/>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const TRUCK_ICONS = {
  recommended: { id: "truck-recommended", url: truckIconUrl(RECOMMENDED_RGB) },
  alternative: { id: "truck-alternative", url: truckIconUrl(ALTERNATIVE_RGB) },
} as const;

type TruckDatum = {
  routeId: string;
  lngLat: LonLat;
  /** Compass heading, clockwise from north. */
  heading: number;
  recommended: boolean;
};

type TripDatum = {
  routeId: string;
  path: LonLat[];
  timestamps: number[];
  recommended: boolean;
};

function truckLayer(id: string, data: TruckDatum[]): IconLayer<TruckDatum> {
  return new IconLayer<TruckDatum>({
    id,
    data,
    getPosition: (d) => d.lngLat,
    getIcon: (d) => {
      const icon = d.recommended ? TRUCK_ICONS.recommended : TRUCK_ICONS.alternative;
      return { ...icon, width: 72, height: 72 };
    },
    getSize: TRUCK_PX,
    sizeUnits: "pixels",
    // Lies flat on the map and turns with the road (deck.gl angles run anticlockwise).
    billboard: false,
    getAngle: (d) => -d.heading,
  });
}

/** Trucks and trips trails on `routes` (the idle view, Play all, and reduced-motion Drive). */
function fleetLayers(routes: PlanRoute[], recommendedId: string, hour: number, trips: TripDatum[]) {
  // The Recommended route's truck last, so it draws on top where trucks meet.
  const ordered = routes.toSorted(
    (a, b) => Number(a.id === recommendedId) - Number(b.id === recommendedId),
  );
  const trucks = ordered.map((route): TruckDatum => {
    const { mile, lngLat } = truckAt(route, hour);
    return {
      routeId: route.id,
      lngLat,
      heading: headingAt(route, mile),
      recommended: route.id === recommendedId,
    };
  });
  const shown = new Set(routes.map((route) => route.id));
  return [
    new TripsLayer<TripDatum>({
      id: "truck-trails",
      data: trips.filter((trip) => shown.has(trip.routeId)),
      getPath: (d) => d.path,
      getTimestamps: (d) => d.timestamps,
      getColor: (d) => (d.recommended ? RECOMMENDED : ALTERNATIVE),
      getWidth: 5,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      currentTime: hour,
      trailLength: TRAIL_HOURS,
      fadeTrail: true,
    }),
    truckLayer("trucks", trucks),
  ];
}

type TrailDatum = { path: LonLat[]; color: Rgba };
type PulseDatum = { lngLat: LonLat; radius: number; color: Rgba };

/**
 * Drive: the road driven so far in each Checkpoint's Risk level on a white casing, a pulse
 * under the truck at Severe and No Travel, and the truck turning with the road.
 */
function driveLayers(route: PlanRoute, recommended: boolean, hour: number): Layer[] {
  const truck = truckAt(route, hour);
  const trail = drivenTrail(route, truck.mile).map((piece): TrailDatum => ({
    path: piece.path,
    color: RISK_STYLES[piece.level].color,
  }));
  const level = checkpointAtMile(route, truck.mile).risk_level;
  const hot = level === "severe" || level === "no_travel";
  // The pulse grows and fades every 1.2 s while the hour moves (frozen while paused).
  const phase = (performance.now() % PULSE_MS) / PULSE_MS;
  const [r, g, b] = RISK_STYLES[level].color;
  const pulse: PulseDatum[] = hot
    ? [{ lngLat: truck.lngLat, radius: 16 + 34 * phase, color: [r, g, b, 115 * (1 - phase)] }]
    : [];
  const shared = { widthUnits: "pixels", capRounded: true, jointRounded: true } as const;
  return [
    new PathLayer<TrailDatum>({
      id: "drive-trail-casing",
      data: trail,
      getPath: (d) => d.path,
      getColor: WHITE,
      getWidth: 11,
      ...shared,
    }),
    new PathLayer<TrailDatum>({
      id: "drive-trail",
      data: trail,
      getPath: (d) => d.path,
      getColor: (d) => d.color,
      getWidth: 6.5,
      ...shared,
    }),
    new ScatterplotLayer<PulseDatum>({
      id: "drive-pulse",
      data: pulse,
      getPosition: (d) => d.lngLat,
      getRadius: (d) => d.radius,
      getFillColor: (d) => d.color,
      radiusUnits: "pixels",
      billboard: false,
    }),
    truckLayer("drive-truck", [
      {
        routeId: route.id,
        lngLat: truck.lngLat,
        heading: headingAt(route, truck.mile),
        recommended,
      },
    ]),
  ];
}

/**
 * The Truck marker and its trail on each Route at the fractional Slider hour `hour`,
 * drawn above every other layer. Idle and Play all: every truck with a fading trips trail.
 * Drive: only the driven Route, its trail coloured by Checkpoint level. With reduced
 * motion, Drive draws its one Route in the Play-all style.
 */
export function usePlaybackLayers(plan: PlanResponse | undefined, hour: number): Layer[] {
  const phase = usePlaybackStore((s) => s.phase);
  const mode = usePlaybackStore((s) => s.mode);
  const routeId = usePlaybackStore((s) => s.routeId);
  const reduced = usePrefersReducedMotion();

  const trips = useMemo<TripDatum[]>(
    () =>
      plan?.routes.map((route) => ({
        routeId: route.id,
        ...tripPath(route),
        recommended: route.id === plan.recommendation.route_id,
      })) ?? [],
    [plan],
  );

  return useMemo(() => {
    if (!plan) return NO_LAYERS;
    const recommendedId = plan.recommendation.route_id;
    const driving = mode === "one" && (phase === "intro" || phase === "playing");
    const driven = driving ? plan.routes.find((route) => route.id === routeId) : undefined;
    if (!driven) return fleetLayers(plan.routes, recommendedId, hour, trips);
    if (reduced) return fleetLayers([driven], recommendedId, hour, trips);
    return driveLayers(driven, driven.id === recommendedId, hour);
  }, [plan, trips, hour, phase, mode, routeId, reduced]);
}
