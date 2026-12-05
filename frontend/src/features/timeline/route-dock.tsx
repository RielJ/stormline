import { Bed, ChevronRight, Coffee, Flag } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { cssEase } from "@/shared/motion/easing";
import { Slider } from "@/shared/ui/slider";
import { DOCK } from "@/shared/layout/layout-metrics";
import type { PlaybackHandle } from "@/features/playback/playback-controls";
import {
  dayClock,
  departureMs,
  formatHours,
  shortClock,
} from "@/features/playback/playback-format";
import { MAX_SLIDER_HOUR, wholeHour } from "@/features/playback/playback-hour";
import { DOCK_COLLAPSE } from "@/features/playback/playback-motion";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { TruckDockCard } from "@/features/playback/truck-card";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { routeLabel } from "@/features/routes/route-format";
import { RouteLetter } from "@/features/routes/route-letter";
import { stepOf, timingOf } from "@/features/routes/route-map-motion";
import { routeFocusStore, useRouteFocus } from "@/features/routes/use-route-focus";
import { DockHeader, KEY_LEVELS, type HeatmapState } from "@/features/timeline/dock-header";
import { LANE_HOURS, pct } from "@/features/timeline/lane-pieces";
import { laneOf, timelineAxis, type Lane } from "@/features/timeline/route-lanes";
import { useUnits } from "@/shared/units/units-store";

/** A drag shorter than this is a click: it selects the lane's Route. */
const CLICK_SLOP_PX = 4;

/** The control bar's height on desktop; a collapsed dock shows only it. */
const HEADER_PX = 50;

type RouteDockProps = {
  plan: PlanResponse;
  heatmap: HeatmapState;
  session: PlaybackHandle;
  /** The Route Drive plays and the lanes mark: the selected one, else the Recommended one. */
  viewed: { route: PlanRoute; index: number };
  /** Phone: a 150 px dock with 28 px lanes and letter-only labels. */
  compact: boolean;
  /**
   * Phone only (spec: Phone layout): `selected` is the compact dock with only the viewed
   * Route's lane, and during Drive Route the Truck card's content in place of the lanes;
   * `all` (the results sheet expanded) shows every lane. Left out: every lane, as on desktop.
   */
  phoneLanes?: "selected" | "all";
};

/**
 * The Day Shift dock at the bottom (v6 `drawDock`): its control bar (`DockHeader`) over one
 * lane per Route on hours 0–48 with its levels, Rest stops and arrival, night shading, an
 * hour axis and the playhead. On desktop it starts expanded and collapses to its control bar:
 * the whole dock slides down (`transform` only) and the lanes leave the accessibility tree.
 */
/** The dock's collapse and expand (`DOCK_COLLAPSE`): `transform` only; none under reduced motion. */
function collapseTransition(reduced: boolean): string | undefined {
  const { duration, ease } = timingOf(stepOf(DOCK_COLLAPSE, "dock"), reduced);
  return duration > 0 ? `transform ${duration}ms ${cssEase(ease)}` : undefined;
}

/** The lanes stay visible while the dock slides down, then hide; they show at once on expand. */
function boardTransition(reduced: boolean, collapsed: boolean): string | undefined {
  const { duration } = timingOf(stepOf(DOCK_COLLAPSE, "dock"), reduced);
  return collapsed && duration > 0 ? `visibility 0s linear ${duration}ms` : undefined;
}

/** The phone dock's size and content: every lane, the viewed lane, or the Truck card. */
function usePhoneDock(phoneLanes: RouteDockProps["phoneLanes"]) {
  const driving = usePlaybackStore((s) => s.mode === "one" && s.phase !== "idle");
  if (phoneLanes !== "selected") return { size: DOCK.phone, only: false, truck: false };
  return driving
    ? { size: DOCK.phone, only: true, truck: true }
    : { size: DOCK.phoneCompact, only: true, truck: false };
}

export function RouteDock({ plan, heatmap, session, viewed, compact, phoneLanes }: RouteDockProps) {
  const phone = usePhoneDock(compact ? phoneLanes : undefined);
  const all = useMemo(() => plan.routes.map(laneOf), [plan]);
  const lanes = useMemo(
    () => (phone.only ? all.filter((lane) => lane.route.id === viewed.route.id) : all),
    [all, phone.only, viewed.route.id],
  );
  const size = compact ? phone.size : DOCK.desktop;
  const [collapsedWish, setCollapsed] = useState(false);
  // The phone dock is already compact and never collapses.
  const collapsed = collapsedWish && !compact;
  const boardId = useId();
  const reduced = usePrefersReducedMotion();

  return (
    <section
      aria-label="Route timeline"
      data-testid="route-dock"
      data-collapsed={collapsed || undefined}
      className="floating-card absolute inset-x-2 z-10 flex flex-col select-none md:inset-x-3"
      data-lanes={compact ? (phone.only ? "selected" : "all") : undefined}
      style={{
        height: size.height,
        // A phone keeps the dock above the home indicator.
        bottom: compact ? `calc(${size.gap}px + env(safe-area-inset-bottom, 0px))` : size.gap,
        transform: collapsed ? `translateY(${size.height - HEADER_PX}px)` : undefined,
        transition: collapseTransition(reduced),
      }}
    >
      <DockHeader
        plan={plan}
        heatmap={heatmap}
        session={session}
        viewed={viewed}
        compact={compact}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((c) => !c)}
        boardId={boardId}
      />
      <div
        id={boardId}
        inert={collapsed}
        data-collapsed={collapsed || undefined}
        className="dock-board flex min-h-0 flex-1 flex-col data-collapsed:invisible"
        style={{ transition: boardTransition(reduced, collapsed) }}
      >
        {phone.truck ? (
          <TruckDockCard plan={plan} variant="phone" />
        ) : (
          <Board plan={plan} lanes={lanes} viewed={viewed.route} compact={compact} />
        )}
      </div>
    </section>
  );
}

type BoardProps = {
  plan: PlanResponse;
  lanes: Lane[];
  viewed: PlanRoute;
  compact: boolean;
};

/** The lane labels beside the tracks: axis, lanes, playhead and the slider. */
function Board({ plan, lanes, viewed, compact }: BoardProps) {
  const axis = useMemo(() => timelineAxis(plan), [plan]);
  const setHour = usePlaybackStore((s) => s.setHour);
  const hour = usePlaybackStore((s) => wholeHour(s.hour));
  const focus = useRouteFocus(plan);
  const units = useUnits();
  const recId = plan.recommendation.route_id;
  const departMs = departureMs(plan.routes[0] ?? viewed);
  const tracksRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; routeId: string | null; moved: boolean } | null>(null);

  // v6 `selectRoute`: a second click on the selected lane goes back to the Recommended route.
  const select = (routeId: string) => routeFocusStore.select(plan, routeId, { toggle: true });

  const hourAtX = (clientX: number) => {
    const rect = tracksRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return wholeHour(((clientX - rect.left) / rect.width) * LANE_HOURS);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const lane = (e.target as HTMLElement).closest<HTMLElement>("[data-route]");
    drag.current = { x: e.clientX, routeId: lane?.dataset.route ?? null, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) {
      if (!d.moved && Math.abs(e.clientX - d.x) < CLICK_SLOP_PX) return;
      d.moved = true;
      routeFocusStore.dismissCard();
      setHour(hourAtX(e.clientX));
      return;
    }
    hover((e.target as HTMLElement).closest<HTMLElement>("[data-route]")?.dataset.route, e.clientX);
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && d.routeId) select(d.routeId);
  };

  // The card shows above the dock at `clientX`; the Route focus ignores it during a Drive.
  const hover = (routeId: string | undefined, clientX: number) => {
    if (routeId)
      routeFocusStore.hover({ routeId, source: "dock", anchor: { kind: "dock", clientX } });
    else leave();
  };
  const leave = () => routeFocusStore.leave("dock");

  // The playhead follows the fractional hour on the compositor, without React renders.
  const playheadRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const paint = (h: number) =>
      playheadRef.current?.style.setProperty("--p", String(pct(h) / 100));
    paint(usePlaybackStore.getState().hour);
    return usePlaybackStore.subscribe((s) => paint(s.hour));
  }, []);

  const laneH = compact ? 28 : 44;
  const axisH = compact ? 18 : 24;

  return (
    <div
      className={cn(
        "grid min-h-0 flex-1",
        compact
          ? "grid-cols-[36px_1fr] pr-4 pb-1.5"
          : "grid-cols-[200px_1fr] pr-6 pb-2.5 max-[1240px]:grid-cols-[168px_1fr]",
      )}
      onMouseLeave={leave}
    >
      <div
        className="grid pl-2"
        style={{ gridTemplateRows: `${axisH}px repeat(${lanes.length}, ${laneH}px)` }}
      >
        <span className="self-center pl-1.5 text-[11px] font-semibold tracking-wide text-slate-400">
          {compact ? null : "Hours after departure"}
        </span>
        {lanes.map(({ route }) => {
          // Its rank in the plan, also when the phone dock shows only this lane.
          const index = plan.routes.findIndex((r) => r.id === route.id);
          const recommended = route.id === recId;
          const lane = focus.get(route.id);
          return (
            <button
              key={route.id}
              type="button"
              data-route={route.id}
              aria-pressed={lane?.pressed ?? false}
              aria-label={`${routeLabel(index)}${recommended ? ", recommended" : ""}, ${formatHours(route.total_time_s / 3600)}`}
              data-dim={lane?.dimmed || undefined}
              className={cn(
                "my-[3px] mr-2 flex min-w-0 items-center gap-2 rounded-lg px-2 text-left transition-[background-color,opacity] duration-150 hover:bg-muted aria-pressed:bg-muted data-dim:opacity-45",
                compact && "my-0.5 mr-1 px-0.5",
              )}
              onClick={() => select(route.id)}
              onMouseMove={() => hover(route.id, laneCardX(tracksRef.current))}
              onFocus={() => routeFocusStore.hover({ routeId: route.id, source: "dock" })}
              onBlur={leave}
            >
              <RouteLetter index={index} recommended={recommended} small={compact} />
              {compact ? null : (
                <span className="grid min-w-0 leading-tight">
                  <b className="truncate text-sm font-semibold">{routeLabel(index)}</b>
                  <small className="text-[11.5px] text-muted-foreground tabular-nums max-[1240px]:hidden">
                    {formatHours(route.total_time_s / 3600)} · {units.distance(route.distance_mi)}
                  </small>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div
        ref={tracksRef}
        className="relative grid cursor-col-resize touch-none"
        style={{ gridTemplateRows: `${axisH}px 1fr` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
      >
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -bottom-1">
          {axis.nights.map((n) => (
            <i
              key={n.h0}
              className="absolute inset-y-0 rounded bg-slate-900/6"
              style={{ left: `${pct(n.h0)}%`, width: `${pct(n.h1) - pct(n.h0)}%` }}
            />
          ))}
        </div>
        <Axis axis={axis} compact={compact} />
        <div
          className="relative grid"
          style={{ gridTemplateRows: `repeat(${lanes.length}, ${laneH}px)` }}
        >
          {lanes.map((lane) => (
            <LaneTrack
              key={lane.route.id}
              lane={lane}
              plan={plan}
              departMs={departMs}
              compact={compact}
              dim={focus.get(lane.route.id)?.dimmed ?? false}
            />
          ))}
        </div>
        <div
          ref={playheadRef}
          aria-hidden
          className="lane-playhead pointer-events-none absolute top-0 -bottom-1 left-0 z-[2] w-full"
        >
          <span className="absolute top-3.5 bottom-0 -left-px w-0.5 rounded-[1px] bg-primary" />
          <span className="absolute top-1.5 -left-[7px] size-3.5 rounded-full bg-primary shadow-[0_0_0_2px_var(--card)]" />
        </div>
        {/* The keyboard and pointer control for the hour: the axis row, over the ticks. */}
        <Slider
          className="absolute inset-x-0 top-0 z-[3] [&_[data-slot=slider-range]]:bg-transparent"
          style={{ height: axisH }}
          trackClassName="bg-transparent"
          thumbClassName="size-3.5 border-0 bg-transparent opacity-0 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-foreground"
          thumbLabel="Hours after departure"
          thumbValueText={`${hour} hours after departure, ${dayClock(departMs, hour, plan.timezone)}`}
          min={0}
          max={MAX_SLIDER_HOUR}
          step={1}
          value={[hour]}
          onPointerDown={(e) => e.stopPropagation()}
          onValueChange={([next]) => {
            if (next !== undefined) setHour(wholeHour(next));
          }}
        />
      </div>
    </div>
  );
}

/** Where a lane label's card anchors: above the tracks' left third. */
function laneCardX(tracks: HTMLElement | null): number {
  const rect = tracks?.getBoundingClientRect();
  return rect ? rect.left + rect.width / 3 : 0;
}

function Axis({ axis, compact }: { axis: ReturnType<typeof timelineAxis>; compact: boolean }) {
  return (
    <div
      aria-hidden
      className="relative after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border"
    >
      {axis.midnights.map((m) => (
        <span
          key={`m${m.h}`}
          className="absolute top-1 bottom-0 w-px bg-slate-900/35"
          style={{ left: `${pct(m.h)}%` }}
        >
          <em className="absolute -top-px left-[5px] text-[11.5px] leading-none font-bold tracking-wide text-foreground not-italic">
            {m.day}
          </em>
        </span>
      ))}
      {axis.ticks.map((t) => (
        <span
          key={t.h}
          className={cn(
            "absolute bottom-0 w-px",
            t.major ? "h-1.5 bg-slate-400" : "h-[3px] bg-border opacity-70",
          )}
          style={{ left: `${pct(t.h)}%` }}
        >
          {t.label && !(compact && t.h % 12 !== 0) ? (
            <em
              className={cn(
                "absolute bottom-2 left-0 text-[11px] leading-none whitespace-nowrap text-muted-foreground not-italic tabular-nums",
                t.h === 0 ? "" : t.h === LANE_HOURS ? "-translate-x-full" : "-translate-x-1/2",
              )}
            >
              {t.h} h
            </em>
          ) : null}
        </span>
      ))}
    </div>
  );
}

type LaneTrackProps = {
  lane: Lane;
  plan: PlanResponse;
  departMs: number;
  compact: boolean;
  dim: boolean;
};

/** One Route's lane (v6 `laneHTML`): levels, Rest stops and the arrive flag. */
function LaneTrack({ lane, plan, departMs, compact, dim }: LaneTrackProps) {
  const { route, totalH, pieces, rests } = lane;
  const tz = plan.timezone;
  const units = useUnits();
  const index = plan.routes.indexOf(route);
  const summary = `${routeLabel(index)}: ${KEY_LEVELS.filter(
    (l) => route.summary.level_miles[l] > 0,
  )
    .map((l) => `${RISK_STYLES[l].label} ${units.levelDistance(route.summary.level_miles[l])}`)
    .join(", ")}; ${route.rest_stops.length} rest stops; arrives ${dayClock(departMs, totalH, tz)}`;
  const barTop = compact ? 6 : 10;
  const barH = compact ? 10 : 12;

  return (
    <div
      role="img"
      aria-label={summary}
      data-route={route.id}
      data-dim={dim || undefined}
      className="relative cursor-pointer transition-opacity duration-150 data-dim:opacity-45"
    >
      <span
        className="absolute inset-x-0 h-0.5 rounded-[1px] bg-slate-900/7"
        style={{ top: barTop + barH / 2 - 1 }}
      />
      <div className="absolute inset-x-0" style={{ top: barTop, height: barH }}>
        {pieces.map((p) => (
          <i
            key={p.h0}
            className="absolute inset-y-0 rounded-[3px] shadow-[inset_0_0_0_1px_rgb(15_23_42/0.12)]"
            style={{
              left: `${pct(p.h0)}%`,
              width: `${pct(p.h1) - pct(p.h0)}%`,
              background: riskCssColor(p.level),
            }}
          />
        ))}
      </div>
      {rests
        .filter((s) => s.startH < LANE_HOURS)
        .map((s) =>
          s.kind === "break" ? (
            <span
              key={s.startH}
              title={`30 min break, ${shortClock(departMs, s.startH, tz)} to ${shortClock(departMs, s.endH, tz)}, ${units.milepost(s.mile)}`}
              className="absolute grid -translate-x-1/2 justify-items-center gap-px"
              style={{ left: `${pct((s.startH + s.endH) / 2)}%`, top: compact ? 2 : 6 }}
            >
              <span
                className={cn(
                  "grid place-items-center rounded-full bg-card text-foreground shadow-[0_0_0_1.5px_var(--muted-foreground)]",
                  compact ? "size-4" : "size-5",
                )}
              >
                <Coffee aria-hidden className={compact ? "size-2.5" : "size-[11px]"} />
              </span>
              {compact ? null : (
                <small className="text-[11px] leading-none whitespace-nowrap text-muted-foreground tabular-nums">
                  {shortClock(departMs, s.startH, tz)}
                </small>
              )}
            </span>
          ) : (
            <span
              key={s.startH}
              title={`10 h off-duty, ${shortClock(departMs, s.startH, tz)} to ${shortClock(departMs, s.endH, tz)}, ${units.milepost(s.mile)}`}
              className="absolute inset-y-0"
              style={{
                left: `${pct(s.startH)}%`,
                width: `${pct(Math.min(LANE_HOURS, s.endH)) - pct(s.startH)}%`,
              }}
            >
              <span
                className="absolute inset-x-[3px] h-0.5 bg-[repeating-linear-gradient(90deg,var(--muted-foreground)_0_4px,transparent_4px_8px)]"
                style={{ top: barTop + barH / 2 - 1 }}
              />
              {compact ? null : (
                <span className="absolute top-[27px] left-1/2 inline-flex -translate-x-1/2 items-center gap-1 text-[11px] leading-none whitespace-nowrap text-foreground tabular-nums">
                  <Bed aria-hidden className="size-3 text-muted-foreground" />
                  Off-duty {shortClock(departMs, s.startH, tz)}–{shortClock(departMs, s.endH, tz)}
                </span>
              )}
            </span>
          ),
        )}
      <ArriveFlag totalH={totalH} departMs={departMs} timeZone={tz} compact={compact} />
    </div>
  );
}

function ArriveFlag({
  totalH,
  departMs,
  timeZone,
  compact,
}: {
  totalH: number;
  departMs: number;
  timeZone: string;
  compact: boolean;
}) {
  const within = totalH <= LANE_HOURS;
  const flip = !within || pct(totalH) > 82;
  const Icon = within ? Flag : ChevronRight;
  return (
    <span
      title={within ? `Arrives ${dayClock(departMs, totalH, timeZone)}` : undefined}
      className={cn(
        "absolute flex items-center gap-1 text-foreground",
        flip ? "-translate-x-full flex-row-reverse pr-1" : "pl-1",
      )}
      style={{
        left: `${within ? pct(totalH) : 100}%`,
        top: compact ? 4 : flip ? 25 : 7,
      }}
    >
      <Icon aria-hidden className="size-[13px]" />
      {compact ? null : (
        <small className="text-[11px] leading-none font-semibold whitespace-nowrap tabular-nums">
          {within ? `Arrives ${dayClock(departMs, totalH, timeZone)}` : "Arrives after 48 h"}
        </small>
      )}
    </span>
  );
}
