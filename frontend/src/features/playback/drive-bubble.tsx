import { ArrowRight, Flag, Weight } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Marker } from "react-map-gl/maplibre";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { useUnits } from "@/shared/units/units-store";
import {
  dayClock,
  departureMs,
  formatHours,
  LOAD_RULE_SHORT,
  shortClock,
  truckWeather,
} from "@/features/playback/playback-format";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { checkpointAtMile, nextEvent, routeEvents } from "@/features/playback/route-events";
import { tripHours, truckAt, type TruckState } from "@/features/playback/truck-at";
import { REST_STOP_STYLES } from "@/features/rest-stops/rest-stop-style";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { useTripStore } from "@/features/trip-form/trip-store";

const NO_FORECAST = "No forecast";
const PARKED_TEXT = { break: "30 min break", off_duty: "10 h off-duty" } as const;

function Swatch({ color, className }: { color: string; className?: string }) {
  return (
    <i
      aria-hidden
      className={cn("inline-block size-2.5 shrink-0 rounded-[3px]", className)}
      style={{ background: color }}
    />
  );
}

function NextLine({ route, hour, truck }: { route: PlanRoute; hour: number; truck: TruckState }) {
  const units = useUnits();
  const next = nextEvent(routeEvents(route), hour, truck.mile);
  if (!next || next.kind === "depart") return null;
  let body: ReactNode;
  if (next.kind === "change") {
    body = (
      <>
        <ArrowRight aria-hidden className="size-3" />
        Next:
        <b className="inline-flex items-center gap-1">
          <Swatch color={riskCssColor(next.to)} className="size-2 rounded-[2px]" />
          {RISK_STYLES[next.to].label}
        </b>
        in {units.distance(Math.max(0, next.mile - truck.mile))}
      </>
    );
  } else if (next.kind === "arrive") {
    body = (
      <>
        <Flag aria-hidden className="size-3" />
        Arrives in {formatHours(next.h - hour)}
      </>
    );
  } else {
    const Icon = REST_STOP_STYLES[next.kind].icon;
    body = (
      <>
        <Icon aria-hidden className="size-3" />
        Next: {PARKED_TEXT[next.kind]} in {formatHours(next.h - hour)}
      </>
    );
  }
  return <div className="mt-1.5 flex items-center gap-1 border-t pt-1.5 tabular-nums">{body}</div>;
}

function BubbleBody({ plan, route, hour }: { plan: PlanResponse; route: PlanRoute; hour: number }) {
  const destination = useTripStore((s) => s.destination?.label.split(",")[0]);
  const units = useUnits();
  const truck = truckAt(route, hour);
  const depart = departureMs(route);
  const cp = checkpointAtMile(route, truck.mile);
  const level = RISK_STYLES[cp.risk_level];
  const weather = truckWeather(cp, units);
  const head = (
    <div className="text-[11px] text-muted-foreground tabular-nums">
      {dayClock(depart, hour, plan.timezone)} · {units.milepost(truck.mile)}
    </div>
  );
  const big = "my-0.5 flex items-center gap-1.5 font-heading text-base leading-tight font-bold";

  if (truck.kind === "arrived") {
    return (
      <>
        {head}
        <div className={big}>
          <Flag aria-hidden className="size-3.5 text-muted-foreground" />
          Arrived{destination ? ` · ${destination}` : ""}
        </div>
      </>
    );
  }
  if (truck.kind === "break" || truck.kind === "off_duty") {
    const Icon = REST_STOP_STYLES[truck.kind].icon;
    return (
      <>
        {head}
        <div className={big}>
          <Icon aria-hidden className="size-3.5 text-muted-foreground" />
          Parked · {PARKED_TEXT[truck.kind]}
        </div>
        <div className="text-muted-foreground tabular-nums">
          Back on the road {shortClock(depart, truck.until, plan.timezone)} ·{" "}
          {weather ? `${level.label} outside` : NO_FORECAST}
        </div>
        <NextLine route={route} hour={hour} truck={truck} />
      </>
    );
  }
  const parts = weather
    ? [
        `Wind ${weather.wind}`,
        weather.snow ? `Snow ${weather.snow}` : null,
        weather.rain ? `Rain ${weather.rain}` : null,
      ].filter(Boolean)
    : [];
  return (
    <>
      {head}
      <div className={big}>
        <Swatch color={riskCssColor(cp.risk_level)} />
        {weather ? level.label : NO_FORECAST}
      </div>
      {weather ? (
        <div className="text-muted-foreground tabular-nums">{parts.join(" · ")}</div>
      ) : null}
      {cp.load_rule ? (
        <div className="mt-0.5 flex items-center gap-1 font-medium text-orange-800">
          <Weight aria-hidden className="size-3" />
          {LOAD_RULE_SHORT[cp.load_rule]}
        </div>
      ) : null}
      <NextLine route={route} hour={hour} truck={truck} />
    </>
  );
}

/** The bubble over the driven truck: time, mile, weather, Risk level and the next event. */
function Bubble({ plan, route, hour }: { plan: PlanResponse; route: PlanRoute; hour: number }) {
  const { lngLat } = truckAt(route, hour);
  return (
    <Marker longitude={lngLat[0]} latitude={lngLat[1]} anchor="bottom" offset={[0, -22]}>
      <div
        data-testid="drive-bubble"
        className="pointer-events-none relative max-w-[250px] min-w-[196px] rounded-[10px] border bg-card px-2.5 py-2 text-xs leading-snug text-card-foreground shadow-lg"
      >
        <BubbleBody plan={plan} route={route} hour={hour} />
        <span
          aria-hidden
          className="absolute -bottom-1.5 left-1/2 size-2.5 -translate-x-1/2 rotate-45 border-r border-b bg-card"
        />
      </div>
    </Marker>
  );
}

const TAG_SIDES = [
  { anchor: "bottom", offset: [0, -14] },
  { anchor: "left", offset: [14, 0] },
  { anchor: "right", offset: [-14, 0] },
] as const;

type TagProps = {
  plan: PlanResponse;
  route: PlanRoute;
  /** The Route's rank: its letter and which side of the truck the tag sits on. */
  index: number;
  hour: number;
};

/** A live tag beside a truck: its Risk level and wind, or what it is parked for, and its mile. */
function LiveTag({ plan, route, index, hour }: TagProps) {
  const units = useUnits();
  const truck = truckAt(route, hour);
  const depart = departureMs(route);
  const side = TAG_SIDES[index % TAG_SIDES.length] ?? TAG_SIDES[0];
  const recommended = route.id === plan.recommendation.route_id;
  let body: ReactNode;
  if (truck.kind === "arrived") {
    body = (
      <>
        <Flag aria-hidden className="size-3 text-muted-foreground" />
        <span>Arrived {shortClock(depart, tripHours(route), plan.timezone)}</span>
      </>
    );
  } else if (truck.kind === "break" || truck.kind === "off_duty") {
    const Icon = REST_STOP_STYLES[truck.kind].icon;
    body = (
      <>
        <Icon aria-hidden className="size-3 text-muted-foreground" />
        <span>
          {truck.kind === "break" ? "Break" : "Off-duty"} · until{" "}
          {shortClock(depart, truck.until, plan.timezone)}
        </span>
      </>
    );
  } else {
    const cp = checkpointAtMile(route, truck.mile);
    const weather = truckWeather(cp, units);
    body = (
      <>
        <Swatch color={riskCssColor(cp.risk_level)} className="size-[9px] rounded-[2px]" />
        {weather ? (
          <span>
            <b>{RISK_STYLES[cp.risk_level].label}</b> · {weather.wind}
            {weather.snow ? ` · snow ${weather.snow}` : ""}
          </span>
        ) : (
          <span className="text-muted-foreground">{NO_FORECAST}</span>
        )}
      </>
    );
  }
  const letter: CSSProperties = recommended
    ? { background: "rgb(37 99 235)", color: "white" }
    : { background: "rgb(100 116 139)", color: "white" };
  return (
    <Marker
      longitude={truck.lngLat[0]}
      latitude={truck.lngLat[1]}
      anchor={side.anchor}
      offset={[...side.offset]}
    >
      <div
        data-testid="live-tag"
        className="pointer-events-none flex h-7 items-center gap-1.5 rounded-lg border bg-card py-0 pr-2 pl-[3px] text-xs leading-none whitespace-nowrap text-card-foreground shadow-lg"
      >
        <span
          className="flex size-[22px] items-center justify-center rounded-md text-[13px] font-semibold"
          style={letter}
        >
          {String.fromCharCode(65 + index)}
        </span>
        {body}
        <small className="text-[11px] text-muted-foreground/70 tabular-nums">
          {units.distance(truck.mile)}
        </small>
      </div>
    </Marker>
  );
}

type DriveBubbleProps = {
  plan: PlanResponse;
};

/**
 * What rides on the trucks while a playback runs: the drive bubble over the driven truck,
 * or a live tag on each truck for Play all (and for Drive with reduced motion). Renders
 * inside `<Map>` (MapShell's `mapOverlays`), as react-map-gl Markers.
 */
export function DriveBubble({ plan }: DriveBubbleProps) {
  const phase = usePlaybackStore((s) => s.phase);
  const mode = usePlaybackStore((s) => s.mode);
  const routeId = usePlaybackStore((s) => s.routeId);
  const hour = usePlaybackStore((s) => s.hour);
  const reduced = usePrefersReducedMotion();

  if (phase !== "intro" && phase !== "playing") return null;
  if (mode === "one") {
    const index = plan.routes.findIndex((r) => r.id === routeId);
    const route = plan.routes[index];
    if (!route) return null;
    return reduced ? (
      <LiveTag plan={plan} route={route} index={index} hour={hour} />
    ) : (
      <Bubble plan={plan} route={route} hour={hour} />
    );
  }
  return plan.routes.map((route, index) => (
    <LiveTag key={route.id} plan={plan} route={route} index={index} hour={hour} />
  ));
}
