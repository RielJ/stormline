import { create } from "zustand";

/** Where the Route summary card is anchored. */
export type RouteCardAnchor =
  /** A pointer on the map, in px from the map container's top-left corner. */
  | { kind: "map"; x: number; y: number }
  /** A pointer over the Route's dock lane: its viewport x (`MouseEvent.clientX`). */
  | { kind: "dock"; clientX: number };

/** The Route whose summary card shows, and where. */
export type HoveredRoute = { routeId: string; anchor: RouteCardAnchor };

type HoveredRouteStore = {
  hovered: HoveredRoute | null;
};

/** Written by the Route layer's onHover (and ticket 14's dock lanes), read by `RouteHoverCard`. */
export const useHoveredRoute = create<HoveredRouteStore>()(() => ({ hovered: null }));

/** After the pointer leaves a Route, its card stays this long (v6), so it does not flicker. */
export const HIDE_DELAY_MS = 140;

let hideTimer: ReturnType<typeof setTimeout> | undefined;

/** Shows the summary card of `routeId` at `anchor`, cancelling a pending hide. */
export function showRouteCard(routeId: string, anchor: RouteCardAnchor): void {
  clearTimeout(hideTimer);
  useHoveredRoute.setState({ hovered: { routeId, anchor } });
}

/**
 * Shows the summary card of `routeId` above the dock, centred on `clientX` (for a dock lane's
 * mousemove). Pair it with `hideRouteCard()` on mouseleave. It does not highlight the line:
 * call `setHoveredRouteId` from the trip store for that, as the map hover does.
 */
export function showRouteCardAboveDock(routeId: string, clientX: number): void {
  showRouteCard(routeId, { kind: "dock", clientX });
}

/** Hides the card after 140 ms, unless another Route is shown first; `now` hides it at once. */
export function hideRouteCard({ now = false }: { now?: boolean } = {}): void {
  clearTimeout(hideTimer);
  const hide = () => useHoveredRoute.setState({ hovered: null });
  if (now) hide();
  else hideTimer = setTimeout(hide, HIDE_DELAY_MS);
}
