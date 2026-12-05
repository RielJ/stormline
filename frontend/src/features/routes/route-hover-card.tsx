import { Flag, MapPin, MoveRight, Weight } from "lucide-react";
import { memo, useLayoutEffect, useRef, type ReactNode } from "react";
import { createStore, useStore } from "zustand";

import type { Checkpoint, PlanResponse, PlanRoute, RiskLevel } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cssEase } from "@/shared/motion/easing";
import { usePointerLeavesMap } from "@/shared/map/use-pointer-leaves-map";
import { useHoveredCheckpoint } from "@/features/checkpoints/hovered-checkpoint";
import {
  dayClock,
  departureMs,
  LOAD_RULE_SHORT,
  shortClock,
} from "@/features/playback/playback-format";
import { useHoveredRestStop } from "@/features/rest-stops/hovered-rest-stop";
import { REST_STOP_STYLES } from "@/features/rest-stops/rest-stop-style";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { KeyNodeDot } from "@/features/routes/key-node-pins";
import { keyNodes, type KeyNode } from "@/features/routes/key-nodes";
import {
  placeAboveDock,
  placeBeside,
  placeNear,
  type Point,
  type Size,
} from "@/features/routes/route-card-placement";
import type { RouteCardAnchor } from "@/features/routes/route-focus";
import {
  HOVER_SUMMARY,
  stepOf,
  SUMMARY_REOPEN_WINDOW_MS,
  timingOf,
} from "@/features/routes/route-map-motion";
import { formatDuration, routeLabel } from "@/features/routes/route-format";
import { routeFocusStore, useRouteCard, useViewedRoute } from "@/features/routes/use-route-focus";
import { useUnits, type Units } from "@/shared/units/units-store";
import { useTripStore } from "@/features/trip-form/trip-store";

/** The card lists at most this many key nodes: the first 9 and the arrival. */
const ROW_LIMIT = 10;
/** Hours the Slider covers; an arrival after it is called out. */
const SLIDER_HOURS = 48;

const RECOMMENDED_BG = "rgb(37 99 235)";
const ALTERNATIVE_BG = "rgb(100 116 139)";

/** Risk score per level; Unknown below Low, as in v6. */
const SCORE: Record<RiskLevel, number> = {
  unknown: -1,
  low: 0,
  moderate: 1,
  high: 2,
  severe: 3,
  no_travel: 4,
};

/** Worst first, for the worst level with miles. */
const WORST_FIRST = [
  "no_travel",
  "severe",
  "high",
  "moderate",
  "low",
  "unknown",
] as const satisfies readonly RiskLevel[];

const REST_TEXT = { break: "30 min break", off_duty: "10 h off-duty" } as const;

/** A Risk level as its icon, in its colour, and its name: never colour alone. */
function Level({ level }: { level: RiskLevel }) {
  const { icon: Icon, label } = RISK_STYLES[level];
  return (
    <span className="inline-flex items-center gap-1">
      <Icon aria-hidden className="size-3 shrink-0" style={{ color: riskCssColor(level) }} />
      {label}
    </span>
  );
}

/** The Deciding condition's value at a Checkpoint: "Wind 41 mph", "Snow 1.2 in/hr". */
function weatherText(cp: Checkpoint, units: Units): string | null {
  switch (cp.deciding_condition) {
    case "wind":
      return cp.wind_mph === null ? null : `Wind ${units.speed(cp.wind_mph)}`;
    case "snow":
      return cp.snow_in === null ? null : `Snow ${units.precipRate(cp.snow_in, "snow")}`;
    case "rain":
      return cp.rain_in === null ? null : `Rain ${units.precipRate(cp.rain_in, "rain")}`;
    default:
      return null;
  }
}

/** The highest Risk level the Route has miles in. */
function worstLevel(route: PlanRoute): RiskLevel {
  const miles = route.summary.level_miles;
  return WORST_FIRST.find((level) => miles[level] > 0) ?? "unknown";
}

/** The Route's length split by Risk level (the text summary sits below it). */
function LevelBar({ route }: { route: PlanRoute }) {
  const miles = route.summary.level_miles;
  const total = WORST_FIRST.reduce((sum, level) => sum + miles[level], 0);
  if (total <= 0) return null;
  return (
    <div aria-hidden className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
      {WORST_FIRST.toReversed().map((level) =>
        miles[level] > 0 ? (
          <div
            key={level}
            className="h-full"
            style={{ width: `${(miles[level] / total) * 100}%`, background: riskCssColor(level) }}
          />
        ) : null,
      )}
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

type RowText = { title: ReactNode; detail: ReactNode; extra?: ReactNode };

function rowText(
  node: KeyNode,
  {
    at,
    clock,
    origin,
    destination,
    units,
  }: {
    units: Units;
    at: (h: number) => string;
    clock: (h: number) => string;
    origin: string | undefined;
    destination: string | undefined;
  },
): RowText {
  const icon = "size-3.5 shrink-0 text-muted-foreground";
  const mile = units.milepost(node.mile);
  switch (node.kind) {
    case "depart":
      return {
        title: (
          <>
            <MapPin aria-hidden className={icon} />
            {origin ? `Depart ${origin}` : "Depart"}
          </>
        ),
        detail: (
          <>
            {at(0)} · starts <Level level={node.level} />
          </>
        ),
      };
    case "arrive":
      return {
        title: (
          <>
            <Flag aria-hidden className={icon} />
            {destination ? `Arrive ${destination}` : "Arrive"}
          </>
        ),
        detail: `${at(node.h)} · ${mile}${node.h > SLIDER_HOURS ? " · after the 48 h window" : ""}`,
      };
    case "level_change": {
      const up = SCORE[node.to] > SCORE[node.from];
      const weather = weatherText(node.checkpoint, units);
      const rule = node.checkpoint.load_rule;
      return {
        title: (
          <>
            <Level level={node.from} />
            <MoveRight aria-label="to" className={icon} />
            <Level level={node.to} />
            {up ? null : (
              <em className="ml-0.5 rounded bg-green-600/10 px-1.5 py-px text-[11px] font-medium text-green-700 not-italic">
                easing
              </em>
            )}
          </>
        ),
        detail: `${mile} · ${at(node.h)}${weather ? ` · ${weather}` : ""}`,
        extra:
          up && rule ? (
            <small className="mt-0.5 flex items-center gap-1 font-medium text-orange-800">
              <Weight aria-hidden className="size-3 shrink-0" />
              {LOAD_RULE_SHORT[rule]}
            </small>
          ) : null,
      };
    }
    case "break":
    case "off_duty": {
      const Icon = REST_STOP_STYLES[node.kind].icon;
      return {
        title: (
          <>
            <Icon aria-hidden className={icon} />
            {REST_TEXT[node.kind]}
          </>
        ),
        detail: (
          <>
            {mile} · {at(node.h)}–{clock(node.endH)} · <Level level={node.level} /> outside
          </>
        ),
      };
    }
  }
}

type CardBodyProps = {
  plan: PlanResponse;
  route: PlanRoute;
  /** The Route's rank, from 0: its letter. */
  index: number;
};

/** v6's `rcardHTML`: the Route's head, level bar, counts and its key nodes. */
const CardBody = memo(function CardBody({ plan, route, index }: CardBodyProps) {
  const origin = useTripStore((s) => s.origin?.label.split(",")[0]);
  const destination = useTripStore((s) => s.destination?.label.split(",")[0]);
  const nodes = keyNodes(route);
  const shown =
    nodes.length > ROW_LIMIT ? [...nodes.slice(0, ROW_LIMIT - 1), ...nodes.slice(-1)] : nodes;
  const changes = nodes.filter((node) => node.kind === "level_change").length;
  const recommended = route.id === plan.recommendation.route_id;
  const label = routeLabel(index);
  const depart = departureMs(route);
  const timeZone = plan.timezone;
  const units = useUnits();
  const text = {
    units,
    at: (h: number) => dayClock(depart, h, timeZone),
    clock: (h: number) => shortClock(depart, h, timeZone),
    origin,
    destination,
  };

  return (
    <>
      <div className="mb-2.5 flex items-center gap-2.5">
        <span
          className="flex size-[34px] shrink-0 items-center justify-center rounded-lg text-lg font-semibold text-white"
          style={{ background: recommended ? RECOMMENDED_BG : ALTERNATIVE_BG }}
        >
          {label.slice(-1)}
        </span>
        <div className="grid min-w-0 leading-tight">
          <b className="truncate font-heading text-[15px] font-bold">{label}</b>
          <small className="text-muted-foreground tabular-nums">
            {recommended ? "Recommended" : `Rank ${index + 1} of ${plan.routes.length}`} ·{" "}
            {units.distance(route.distance_mi)} · {formatDuration(route.total_time_s)}
          </small>
        </div>
      </div>
      <LevelBar route={route} />
      <p className="mt-2 mb-1.5 flex flex-wrap items-center gap-x-1 text-muted-foreground tabular-nums">
        {plural(changes, "risk change")} · {plural(route.rest_stops.length, "rest stop")} · worst{" "}
        <Level level={worstLevel(route)} />
      </p>
      <ol aria-label="Key nodes" className="grid">
        {shown.map((node) => {
          const { title, detail, extra } = rowText(node, text);
          return (
            <li
              key={node.n}
              className="relative grid grid-cols-[22px_1fr] gap-2 py-[3px] not-first:before:absolute not-first:before:-top-1 not-first:before:left-[9px] not-first:before:h-2 not-first:before:w-0.5 not-first:before:bg-border not-first:before:content-['']"
            >
              <KeyNodeDot node={node} />
              <div className="grid min-w-0 gap-px leading-tight">
                <b className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">
                  {title}
                </b>
                <small className="text-muted-foreground tabular-nums">{detail}</small>
                {extra}
              </div>
            </li>
          );
        })}
      </ol>
      {nodes.length > ROW_LIMIT ? (
        <p className="mt-1.5 text-[11.5px] text-muted-foreground/70">
          +{nodes.length - ROW_LIMIT} more on the map pins
        </p>
      ) : null}
      <p className="mt-1.5 border-t pt-2 text-[11.5px] text-muted-foreground/70">
        Numbers match the pins on the map · click a pin for Checkpoint detail
      </p>
    </>
  );
});

/** The card's top-left corner in the map container for its anchor. */
function placeCard({
  anchor,
  origin,
  container,
  card,
  dockHeight,
}: {
  anchor: RouteCardAnchor;
  /** The map container's viewport position. */
  origin: { left: number; top: number };
  container: Size;
  card: Size;
  dockHeight: number;
}): Point {
  switch (anchor.kind) {
    case "map":
      return placeNear({ pointer: anchor, container, card, dockHeight });
    case "dock":
      return placeAboveDock({
        pointerX: anchor.clientX - origin.left,
        container,
        card,
        dockHeight,
      });
    case "page": {
      const x = anchor.clientX - origin.left;
      const clear = anchor.clear
        ? { left: anchor.clear.left - origin.left, right: anchor.clear.right - origin.left }
        : { left: x, right: x };
      return placeBeside({
        pointerY: anchor.clientY - origin.top,
        clear,
        container,
        card,
        dockHeight,
      });
    }
    default: {
      const _exhaustive: never = anchor;
      return _exhaustive;
    }
  }
}

type PlacedCardProps = {
  anchor: RouteCardAnchor;
  /** The fade-in's length and curve. */
  fade: { duration: number; ease: string };
  dockHeight: number;
  label: string;
  children: ReactNode;
};

/** Positions the card beside the map pointer or above the dock, inside the map container. */
function PlacedCard({ anchor, fade, dockHeight, label, children }: PlacedCardProps) {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.offsetParent;
    if (!el || !box) return;
    const container = { width: box.clientWidth, height: box.clientHeight };
    const card = { width: el.offsetWidth, height: el.offsetHeight };
    const origin = box.getBoundingClientRect();
    const { x, y } = placeCard({ anchor, origin, container, card, dockHeight });
    // The fade-in keyframe animates `transform`, so the position uses `translate`. The card also has
    // `transition-none`: `duration-*` alone transitions every property, so the first position slid
    // in from the map's corner.
    el.style.translate = `${x}px ${y}px`;
  });

  return (
    <section
      ref={ref}
      aria-label={`${label} summary`}
      data-testid="route-hover-card"
      className="pointer-events-none absolute top-0 left-0 z-10 w-80 animate-in overflow-auto rounded-xl border bg-card p-3 text-[12.5px] text-card-foreground shadow-lg transition-none fade-in-0"
      style={{
        maxHeight: `calc(100% - ${dockHeight}px - 40px)`,
        animationDuration: `${fade.duration}ms`,
        animationTimingFunction: fade.ease,
      }}
    >
      {children}
    </section>
  );
}

/**
 * The summary gate: the Route whose summary may show, and when the last one closed
 * (`performance.now()`), for the quick reopen.
 */
const summaryGate = createStore<{ readyId: string | null; closedAt: number }>(() => ({
  readyId: null,
  closedAt: Number.NEGATIVE_INFINITY,
}));

/**
 * The Route whose summary may show (spec: Completed Trip plan motion): a hovered Route's
 * summary waits for the pointer to rest (`HOVER_SUMMARY`), unless a summary is already open
 * or one closed within `SUMMARY_REOPEN_WINDOW_MS`, which opens it at once. The highlight does
 * not wait: the Route focus applies it.
 */
function useRestedRouteId(routeId: string | null, restMs: number): string | null {
  // A layout effect, so a summary that switches Routes at once never misses a paint.
  useLayoutEffect(() => {
    const { readyId, closedAt } = summaryGate.getState();
    if (routeId === null) {
      if (readyId !== null) summaryGate.setState({ readyId: null, closedAt: performance.now() });
      return;
    }
    const show = () => summaryGate.setState({ readyId: routeId });
    const quick = performance.now() - closedAt < SUMMARY_REOPEN_WINDOW_MS;
    if (readyId !== null || quick || restMs <= 0) {
      show();
      return;
    }
    const timer = setTimeout(show, restMs);
    return () => clearTimeout(timer);
  }, [routeId, restMs]);
  return useStore(summaryGate, (s) => s.readyId);
}

type RouteHoverCardProps = {
  plan: PlanResponse;
  /** Height kept clear at the bottom of the map for the dock (v6: 232), 0 without one. */
  dockHeight?: number;
};

/**
 * The summary card the Route focus shows (a Route hovered on the map, on its tab or in its
 * dock lane); `RouteKeyNodes` shows the hovered Route's pins meanwhile. Hidden while a
 * Checkpoint or Rest stop tooltip shows; the Route focus hides it during a Drive. It opens
 * after a short rest and fades in (`useRestedRouteId`). Renders inside `<Map>` (MapShell's
 * `mapOverlays`).
 */
export function RouteHoverCard({ plan, dockHeight = 0 }: RouteHoverCardProps) {
  usePointerLeavesMap(() => routeFocusStore.leave("map"));
  const focused = useRouteCard(plan);
  // A tab hover previews an alternative: the selected Route's tab needs no summary, because
  // the right card's panel already shows that Route (also right after a click on the tab).
  const viewedId = useViewedRoute(plan).route.id;
  const fromTab = useStore(routeFocusStore, (s) => s.hovered?.source === "switcher");
  const card = focused && fromTab && focused.routeId === viewedId ? null : focused;
  const tooltip = useHoveredCheckpoint((s) => s.hovered !== null);
  const restTooltip = useHoveredRestStop((s) => s.hovered !== null);
  const reduced = usePrefersReducedMotion();
  const timing = timingOf(stepOf(HOVER_SUMMARY, "summary"), reduced);
  const readyId = useRestedRouteId(card?.routeId ?? null, timing.at);

  const index = card ? plan.routes.findIndex((r) => r.id === card.routeId) : -1;
  const route = plan.routes[index];
  if (!card || !route || card.routeId !== readyId || tooltip || restTooltip) return null;

  return (
    <PlacedCard
      anchor={card.anchor}
      fade={{ duration: timing.duration, ease: cssEase(timing.ease) }}
      dockHeight={dockHeight}
      label={routeLabel(index)}
    >
      <CardBody plan={plan} route={route} index={index} />
    </PlacedCard>
  );
}
