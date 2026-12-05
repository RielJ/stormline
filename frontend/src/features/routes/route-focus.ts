// This file stays React-free; the playback-store wiring and the React hooks live in
// `use-route-focus.ts`.
import { createStore, type StoreApi } from "zustand/vanilla";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { leadingRoute } from "@/features/recommendation/leading-route";

/** Where the Route summary card is anchored. */
export type RouteCardAnchor =
  /** A pointer on the map, in px from the map container's top-left corner. */
  | { kind: "map"; x: number; y: number }
  /** A pointer over the Route's dock lane: its viewport x (`MouseEvent.clientX`). */
  | { kind: "dock"; clientX: number }
  /**
   * A pointer anywhere else on the page (a Route tab): its viewport position, and optionally
   * the viewport span of the surface it is over, which the card keeps clear of.
   */
  | {
      kind: "page";
      clientX: number;
      clientY: number;
      clear?: { left: number; right: number };
    };

/**
 * Where a hover comes from. A leave clears only a hover from its own source, so the map
 * losing a line does not clear a lane the keyboard focused.
 */
export type HoverSource = "map" | "dock" | "switcher";

/** What the module needs from the playback store, read only. */
export type PlaybackView = {
  phase: "idle" | "intro" | "playing" | "outro";
  mode: "one" | "all";
  routeId: string | null;
};

/** The intents written so far. Read it only through `routeFocus` and `routeCard`. */
export type RouteFocusState = {
  /** The Route under the pointer or keyboard focus, and from where. */
  hovered: { routeId: string; source: HoverSource } | null;
  /**
   * The Route chosen in the Recommendation card or the lanes (v6 `viewed`), kept as an id even
   * when it is the Recommended route, so a re-plan that changes the ranking keeps showing it.
   * Null, or an id the plan lacks: the Recommended route. A new origin or destination clears it.
   */
  selectedId: string | null;
  /** The summary card and its anchor. It outlives its hover by `HIDE_DELAY_MS`. */
  card: { routeId: string; anchor: RouteCardAnchor } | null;
};

/** How strongly a Route stands out on the map, strongest first. */
export type RouteEmphasis = "hovered" | "selected" | "recommended" | "other";

/** The one answer every view reads for a Route. */
export type RouteFocus = {
  /**
   * hovered > selected > recommended > other: the Route line's colour and width and the
   * draw order of lines and Rest stop pins. `selected` is a selection other than the
   * Recommended route. Nothing is hovered during a Drive.
   */
  emphasis: RouteEmphasis;
  /** The leading Route: the Recommended route, or the fastest one with no weather. */
  recommended: boolean;
  /** The Route a Drive follows. */
  driven: boolean;
  /** Its lane fades behind the driven Route, else behind a non-recommended selection. */
  dimmed: boolean;
  /** Its lane is the one shown: the driven Route, else the viewed one. */
  pressed: boolean;
};

/** The summary card to draw, or null. */
export type RouteCard = {
  routeId: string;
  anchor: RouteCardAnchor;
  /** Its key-node pins show only while no playback runs. */
  pins: boolean;
};

/** After the pointer leaves a Route, its card stays this long (v6), so it does not flicker. */
export const HIDE_DELAY_MS = 140;

/** Draw order of an emphasis: higher draws on top. */
export const EMPHASIS_RANK: Record<RouteEmphasis, number> = {
  other: 0,
  recommended: 1,
  selected: 2,
  hovered: 3,
};

export const INITIAL_ROUTE_FOCUS: RouteFocusState = { hovered: null, selectedId: null, card: null };

/** The Route a Drive follows: a `one` playback that is not idle. Null otherwise. */
export function drivenRouteId(playback: PlaybackView): string | null {
  return playback.phase !== "idle" && playback.mode === "one" ? playback.routeId : null;
}

/** Any playback runs: the selection is fixed (v6 `selectRoute`). */
export function selectionLocked(playback: PlaybackView): boolean {
  return playback.phase !== "idle";
}

/**
 * The Route the result surfaces lead with: the Recommended route, or the fastest one when
 * every Checkpoint is Unknown (09's `leadingRoute`), so the map, the tabs and the lanes agree.
 */
function leadingId(plan: Pick<PlanResponse, "routes" | "recommendation">): string {
  return leadingRoute(plan).route.id;
}

/**
 * The selected Route: the one the cards, lanes, map and Drive show. The selection while the
 * plan has it, else the leading Route (v6 `viewed`).
 */
export function viewedRoute(
  plan: PlanResponse,
  selectedId: string | null,
): { route: PlanRoute; index: number } {
  const find = (id: string | null) => plan.routes.findIndex((r) => r.id === id);
  let index = find(selectedId);
  if (index < 0) index = Math.max(0, find(leadingId(plan)));
  const route = plan.routes[index];
  if (!route) throw new Error("A Trip plan has at least one Route");
  return { route, index };
}

/**
 * Every Route's answer. `hoveredId` and `selectedId` come from the state, `drivenId` from
 * `drivenRouteId`.
 */
export function routeFocus(
  plan: PlanResponse,
  {
    hoveredId,
    selectedId,
    drivenId,
  }: {
    hoveredId: string | null;
    selectedId: string | null;
    drivenId: string | null;
  },
): Map<string, RouteFocus> {
  const recommendedId = leadingId(plan);
  const viewedId = viewedRoute(plan, selectedId).route.id;
  const selected = viewedId === recommendedId ? null : viewedId;
  const hovered = drivenId === null ? hoveredId : null;
  // The lane the others dim behind: the driven Route, else a non-recommended selection.
  const focus = drivenId ?? selected;
  const pressedId = drivenId ?? viewedId;
  return new Map(
    plan.routes.map((route) => {
      const recommended = route.id === recommendedId;
      const emphasis: RouteEmphasis =
        route.id === hovered
          ? "hovered"
          : route.id === selected
            ? "selected"
            : recommended
              ? "recommended"
              : "other";
      return [
        route.id,
        {
          emphasis,
          recommended,
          driven: route.id === drivenId,
          dimmed: focus !== null && route.id !== focus,
          pressed: route.id === pressedId,
        },
      ];
    }),
  );
}

/** The summary card to draw: none during a Drive or for a Route the plan lacks. */
export function routeCard(
  plan: PlanResponse,
  card: RouteFocusState["card"],
  playback: PlaybackView,
): RouteCard | null {
  if (!card || drivenRouteId(playback) !== null) return null;
  if (!plan.routes.some((r) => r.id === card.routeId)) return null;
  return { ...card, pins: playback.phase === "idle" };
}

/**
 * A hover intent. Without an anchor (keyboard focus) no card shows. An anchor means a pointer
 * hover: it is ignored on a device without a fine hovering pointer (touch), where a tap
 * would otherwise leave a preview behind.
 */
export type HoverIntent = { routeId: string; source: HoverSource; anchor?: RouteCardAnchor };

/** The intents, applied to one store. */
export type RouteFocusActions = {
  /**
   * Hovers a Route: it stands out, and with an anchor its card shows there at once. During a
   * Drive it does nothing beyond ending the source's own hover.
   */
  hover: (intent: HoverIntent) => void;
  /**
   * The pointer or focus left `source`: clears its hover, if it still holds one, and hides the
   * card after `HIDE_DELAY_MS` (`now`: at once).
   */
  leave: (source: HoverSource, options?: { now?: boolean }) => void;
  /**
   * Selects a Route, unless a playback runs. `toggle` (the lanes): a second click on a
   * non-recommended selection goes back to the Recommended route.
   */
  select: (plan: PlanResponse, routeId: string, options?: { toggle?: boolean }) => void;
  /** Back to the Recommended route, as for a new origin or destination. */
  clearSelection: () => void;
  /** Hides the card at once and keeps the hover (a drag over the lanes). */
  dismissCard: () => void;
  /** A new plan moved or removed the hovered Route: drop the hover and its card. */
  dropHover: () => void;
};

export type RouteFocusStore = StoreApi<RouteFocusState> & RouteFocusActions;

/**
 * The store behind the Route focus. `playback` reads the playback store (read only);
 * `canPreview` says whether the device has a fine hovering pointer (`(hover: hover) and
 * (pointer: fine)`). The hide timer uses the global `setTimeout`, so tests can mock it.
 */
export function createRouteFocusStore(
  playback: () => PlaybackView,
  { canPreview = () => true }: { canPreview?: () => boolean } = {},
): RouteFocusStore {
  const store = createStore<RouteFocusState>()(() => INITIAL_ROUTE_FOCUS);
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelHide = () => {
    clearTimeout(hideTimer);
    hideTimer = undefined;
  };
  const hideCard = (now: boolean) => {
    cancelHide();
    const hide = () => store.setState({ card: null });
    if (now) hide();
    else hideTimer = setTimeout(hide, HIDE_DELAY_MS);
  };

  const leave: RouteFocusActions["leave"] = (source, { now = false } = {}) => {
    if (store.getState().hovered?.source !== source) return;
    store.setState({ hovered: null });
    hideCard(now);
  };

  return {
    ...store,
    hover: ({ routeId, source, anchor }) => {
      if (anchor && !canPreview()) return;
      if (drivenRouteId(playback()) !== null) {
        leave(source, { now: true });
        return;
      }
      const { hovered, card } = store.getState();
      const next: Partial<RouteFocusState> = {};
      if (hovered?.routeId !== routeId || hovered.source !== source) {
        next.hovered = { routeId, source };
      }
      if (anchor) {
        cancelHide();
        next.card = { routeId, anchor };
      } else if (card && card.routeId !== routeId) {
        cancelHide();
        next.card = null;
      }
      store.setState(next);
    },
    leave,
    select: (plan, routeId, { toggle = false } = {}) => {
      if (selectionLocked(playback())) return;
      const recommendedId = leadingId(plan);
      const viewedId = viewedRoute(plan, store.getState().selectedId).route.id;
      const back = toggle && viewedId === routeId && routeId !== recommendedId;
      store.setState({ selectedId: back ? recommendedId : routeId });
    },
    clearSelection: () => store.setState({ selectedId: null }),
    dismissCard: () => hideCard(true),
    dropHover: () => {
      cancelHide();
      store.setState({ hovered: null, card: null });
    },
  };
}
