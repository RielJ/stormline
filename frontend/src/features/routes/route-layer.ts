import type { Layer, PickingInfo } from "@deck.gl/core";
import { TripsLayer } from "@deck.gl/geo-layers";
import { PathLayer } from "@deck.gl/layers";
import { useLayoutEffect, useMemo, useRef } from "react";
import { createStore, useStore } from "zustand";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { createSequenceController, type SequenceController } from "@/shared/motion/sequence";
import { usePickStore } from "@/features/map-pick/pick-store";
import { drawTimestamps } from "@/features/reveal/reveal-plan";
import { useRevealStore } from "@/features/reveal/reveal-store";
import { mixNumber, mixRgba, type Rgba } from "@/features/routes/accessor-tween";
import type { RouteFocus } from "@/features/routes/route-focus";
import { ROUTE_SELECT } from "@/features/routes/route-map-motion";
import { routeFocusStore, useRouteFocus } from "@/features/routes/use-route-focus";

/**
 * How a Route line looks (spec: Map presentation): the selected Route is a strong blue line
 * on a white casing, a hovered alternative stands out in dark slate, and the other
 * alternatives are thinner neutral lines.
 */
export type RouteLook = "selected" | "hovered" | "other";

export type RouteStyle = { color: Rgba; width: number };

export const ROUTE_STYLES: Record<RouteLook, RouteStyle> = {
  selected: { color: [37, 99, 235, 255], width: 6 },
  hovered: { color: [30, 41, 59, 235], width: 5 },
  other: { color: [100, 116, 139, 200], width: 3 },
};

/** Draw order: higher draws on top, so a hovered alternative shows over the selection. */
const LOOK_RANK: Record<RouteLook, number> = { other: 0, selected: 1, hovered: 2 };

const CASING: Rgba = [255, 255, 255, 230];
const NO_CASING: Rgba = [255, 255, 255, 0];
const CASING_WIDTH = 10;
const NO_LAYERS: Layer[] = [];

/**
 * The look of one Route from its Route focus. The selected Route (`pressed`: the viewed one,
 * or the driven one during a Drive) stays blue when hovered; any other hovered Route stands out.
 */
export function routeLook(focus: RouteFocus | undefined): RouteLook {
  if (!focus) return "other";
  if (focus.pressed) return "selected";
  return focus.emphasis === "hovered" ? "hovered" : "other";
}

/**
 * The Select restyle in flight (spec: Completed Trip plan motion): Route `to` turns blue and
 * thickens while Route `from` thins to neutral, both by `t`. At rest `t` is 1.
 */
type SelectTween = { from: string | null; to: string | null; t: number };

const selectTween = createStore<SelectTween>(() => ({ from: null, to: null, t: 1 }));

/**
 * How selected each Route looks, 0 (neutral) to 1 (blue and thick), with the Select restyle
 * applied. Pure.
 */
export function selectedWeight({
  routeId,
  look,
  tween,
}: {
  routeId: string;
  look: RouteLook;
  tween: SelectTween;
}): number {
  if (routeId === tween.to) return tween.t;
  if (routeId === tween.from) return 1 - tween.t;
  return look === "selected" ? 1 : 0;
}

/**
 * Plays the Select restyle from 00a's sequence controller whenever the selected Route changes
 * within one Trip plan; a new Trip plan (or the first selection) starts at rest. It runs in a
 * layout effect, so deck.gl never draws the new selection before its first frame. Reduced
 * motion jumps to the end.
 */
function useSelectTween(plan: PlanResponse | undefined, selectedId: string | null): SelectTween {
  const reduced = usePrefersReducedMotion();
  const last = useRef<{ planId: string | undefined; selectedId: string | null }>({
    planId: undefined,
    selectedId: null,
  });
  const controller = useRef<SequenceController | null>(null);
  const planId = plan?.plan_id;
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = { planId, selectedId };
    if (prev.planId === planId && prev.selectedId === selectedId) return;
    controller.current?.stop();
    controller.current = null;
    if (prev.planId !== planId || prev.selectedId === null || selectedId === null) {
      selectTween.setState({ from: null, to: null, t: 1 });
      return;
    }
    selectTween.setState({ from: prev.selectedId, to: selectedId, t: 0 });
    const run = createSequenceController({
      sequence: ROUTE_SELECT,
      reducedMotion: reduced,
      onFrame: (frame) => selectTween.setState({ t: frame[0]?.progress ?? 1 }),
    });
    controller.current = run;
    void run.play();
  }, [planId, selectedId, reduced]);
  useLayoutEffect(() => () => controller.current?.stop(), []);
  return useStore(selectTween);
}

/** One Route as the reveal draws it: each vertex's share of the Route's length. */
type DrawDatum = { route: PlanRoute; timestamps: number[] };

/**
 * Hovering a Route line highlights it and shows its summary card beside the pointer
 * (MapShell's 8 px pick radius makes the thin line easy to hit). Leaving it hides the card
 * after 140 ms. The Route focus ignores it during a Drive and on a touch screen.
 */
function onRouteHover({ object, x, y }: PickingInfo<PlanRoute>): void {
  if (object)
    routeFocusStore.hover({ routeId: object.id, source: "map", anchor: { kind: "map", x, y } });
  else routeFocusStore.leave("map");
}

/**
 * The Routes on the map. Once the reveal has drawn them (and outside a reveal), PathLayers
 * draw every Route by its look: the selected Route blue on a white casing, a hovered
 * alternative in dark slate, the others thin and neutral. Clicking a line selects its Route
 * without moving the camera. With every Checkpoint Unknown the fastest Route leads, never one
 * the weather picked (`leadingRoute`, through the Route focus).
 *
 * During the reveal (spec: Reveal) each Route draws from origin to destination in Route
 * letter order: one TripsLayer per Route whose `currentTime` is its drawn share, over data
 * built once per Trip plan. Until the leading step every Route has the neutral style; then
 * the selected Route turns blue and thickens: the reveal controller's `leading` progress mixes
 * each accessor (`accessor-tween.ts`) through `updateTriggers`, with no deck.gl `transitions`.
 * Selecting another Route later plays the Select restyle (`useSelectTween`) the same way.
 */
export function useRouteLayers(plan: PlanResponse | undefined): Layer[] {
  const focus = useRouteFocus(plan);
  const frame = useRevealStore((s) => s.frame);
  // Each Route's draw data, built once per Trip plan; the reveal only moves `currentTime`.
  const drawData = useMemo<DrawDatum[][]>(
    () =>
      plan?.routes.map((route) => [{ route, timestamps: drawTimestamps(route.polyline) }]) ?? [],
    [plan],
  );
  const drawing = drawData.some((_, i) => (frame.routes[i] ?? 1) < 1);
  const leading = frame.leading;

  const drawLayers = useMemo(() => {
    if (!drawing) return NO_LAYERS;
    return drawData.map(
      (data, i) =>
        new TripsLayer<DrawDatum>({
          id: `route-draw-${i}`,
          data,
          getPath: (d) => d.route.polyline,
          getTimestamps: (d) => d.timestamps,
          getColor: ROUTE_STYLES.other.color,
          getWidth: ROUTE_STYLES.other.width,
          widthUnits: "pixels",
          capRounded: true,
          jointRounded: true,
          fadeTrail: false,
          trailLength: 2,
          currentTime: frame.routes[i] ?? 1,
        }),
    );
  }, [drawing, drawData, frame.routes]);

  // Each Route's look, rebuilt on a focus change only.
  const looks = useMemo(() => {
    if (!plan || !focus) return null;
    return new Map(plan.routes.map((route) => [route.id, routeLook(focus.get(route.id))]));
  }, [plan, focus]);
  const selectedId = useMemo(() => {
    if (!looks) return null;
    for (const [id, look] of looks) if (look === "selected") return id;
    return null;
  }, [looks]);
  const tween = useSelectTween(plan, selectedId);
  const thinning = tween.t < 1 ? tween.from : null;
  // Data in draw order, rebuilt on a focus change or at the ends of a restyle, never for a
  // reveal or restyle frame.
  const pathData = useMemo(() => {
    if (!plan || !looks) return null;
    const lookOf = (route: PlanRoute) => looks.get(route.id) ?? "other";
    return {
      routes: plan.routes.toSorted((a, b) => LOOK_RANK[lookOf(a)] - LOOK_RANK[lookOf(b)]),
      // The old selection keeps its casing while it thins.
      casing: plan.routes.filter((route) => lookOf(route) === "selected" || route.id === thinning),
    };
  }, [plan, looks, thinning]);

  const pathLayers = useMemo(() => {
    if (!plan || !pathData || !looks || drawing) return NO_LAYERS;
    const { other, selected, hovered } = ROUTE_STYLES;
    const lookOf = (route: PlanRoute) => looks.get(route.id) ?? "other";
    const weightOf = (route: PlanRoute) =>
      selectedWeight({ routeId: route.id, look: lookOf(route), tween });
    // A hovered alternative stands out at once; the selection eases between neutral and blue.
    const styleOf = (route: PlanRoute): RouteStyle => {
      if (lookOf(route) === "hovered") return hovered;
      const t = weightOf(route);
      return {
        color: mixRgba({ from: other.color, to: selected.color, t }),
        width: mixNumber({ from: other.width, to: selected.width, t }),
      };
    };
    // Before the leading step every Route is neutral; `leading` mixes it to its final style.
    const colorOf = (route: PlanRoute): Rgba =>
      mixRgba({ from: other.color, to: styleOf(route).color, t: leading });
    const widthOf = (route: PlanRoute): number =>
      mixNumber({ from: other.width, to: styleOf(route).width, t: leading });
    const casingOf = (route: PlanRoute): Rgba =>
      mixRgba({ from: NO_CASING, to: CASING, t: leading * weightOf(route) });
    return [
      new PathLayer<PlanRoute>({
        id: "route-selected-casing",
        data: pathData.casing,
        getPath: (route) => route.polyline,
        getColor: casingOf,
        getWidth: CASING_WIDTH,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        updateTriggers: { getColor: [leading, tween] },
      }),
      new PathLayer<PlanRoute>({
        id: "routes",
        data: pathData.routes,
        getPath: (route) => route.polyline,
        getColor: colorOf,
        getWidth: widthOf,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        pickable: true,
        onHover: onRouteHover,
        // A click selects the Route and never moves the camera; not while picking a place.
        onClick: ({ object }: PickingInfo<PlanRoute>) => {
          if (!object || usePickStore.getState().field) return;
          routeFocusStore.select(plan, object.id);
        },
        updateTriggers: {
          getColor: [looks, leading, tween],
          getWidth: [looks, leading, tween],
        },
      }),
    ];
  }, [plan, pathData, looks, drawing, leading, tween]);

  return drawing ? drawLayers : pathLayers;
}
