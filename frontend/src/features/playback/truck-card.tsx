import { ArrowRight, Flag, Weight } from "lucide-react";
import { memo, type CSSProperties, type ReactNode } from "react";
import { motion } from "motion/react";
import { Marker } from "react-map-gl/maplibre";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { useIsPhone } from "@/shared/layout/use-is-phone";
import { AnchoredCard } from "@/shared/map/anchored-card";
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
import { CARD_START_SCALE, DRIVE_START } from "@/features/playback/playback-motion";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { checkpointAtMile, nextEvent, routeEvents } from "@/features/playback/route-events";
import { tripHours, truckAt } from "@/features/playback/truck-at";
import { REST_STOP_STYLES } from "@/features/rest-stops/rest-stop-style";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { motionTransition, stepOf } from "@/features/routes/route-map-motion";
import { useTripStore } from "@/features/trip-form/trip-store";

const NO_FORECAST = "No forecast";
const PARKED_TEXT = { break: "30 min break", off_duty: "10 h off-duty" } as const;

/** The card's anchor moves in steps this small: well under a mile, finer than a frame shows. */
const ANCHOR_STEP_H = 0.01;
/** The card's text changes in steps of this many hours (6 minutes), not every frame. */
const TEXT_STEP_H = 0.1;

function step(hour: number, by: number): number {
  return Math.round(hour / by) * by;
}

function Swatch({ color, className }: { color: string; className?: string }) {
  return (
    <i
      aria-hidden
      className={cn("inline-block size-2.5 shrink-0 rounded-[3px]", className)}
      style={{ background: color }}
    />
  );
}

/**
 * The next event ahead of the Truck (a Risk level change, a Break, an off-duty period or
 * arrival) with the distance and the ETA to it.
 */
function NextEvent({
  plan,
  route,
  hour,
  mile,
}: {
  plan: PlanResponse;
  route: PlanRoute;
  hour: number;
  mile: number;
}) {
  const units = useUnits();
  const next = nextEvent(routeEvents(route), hour, mile);
  if (!next || next.kind === "depart") return null;
  let what: ReactNode;
  if (next.kind === "change") {
    what = (
      <>
        <ArrowRight aria-hidden className="size-3" />
        <span className="inline-flex items-center gap-1 font-semibold">
          <Swatch color={riskCssColor(next.to)} className="size-2 rounded-[2px]" />
          {RISK_STYLES[next.to].label}
        </span>
      </>
    );
  } else if (next.kind === "arrive") {
    what = (
      <>
        <Flag aria-hidden className="size-3" />
        <span className="font-semibold">Arrival</span>
      </>
    );
  } else {
    const Icon = REST_STOP_STYLES[next.kind].icon;
    what = (
      <>
        <Icon aria-hidden className="size-3" />
        <span className="font-semibold">{PARKED_TEXT[next.kind]}</span>
      </>
    );
  }
  const away = units.distance(Math.max(0, next.mile - mile));
  const eta = shortClock(departureMs(route), next.h, plan.timezone);
  return (
    <div data-testid="truck-card-next" className="mt-1.5 grid gap-0.5 border-t pt-1.5 tabular-nums">
      <div className="flex items-center gap-1">
        <span className="text-muted-foreground">Next:</span>
        {what}
      </div>
      <div className="text-muted-foreground">
        in {away} · {formatHours(Math.max(0, next.h - hour))} · ETA {eta}
      </div>
    </div>
  );
}

type BodyProps = { plan: PlanResponse; route: PlanRoute; hour: number };

/** What the Truck card says at `hour` (stepped, so it does not re-render every frame). */
const TruckCardBody = memo(function TruckCardBody({ plan, route, hour }: BodyProps) {
  const destination = useTripStore((s) => s.destination?.label.split(",")[0]);
  const units = useUnits();
  const truck = truckAt(route, hour);
  const depart = departureMs(route);
  const cp = checkpointAtMile(route, truck.mile);
  const level = RISK_STYLES[cp.risk_level];
  const weather = truckWeather(cp, units);
  const head = (
    <div className="flex justify-between gap-3 text-[11px] text-muted-foreground tabular-nums">
      <span>
        Hour {hour.toFixed(1)} · {units.milepost(truck.mile)}
      </span>
      <span>{dayClock(depart, hour, plan.timezone)}</span>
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
        <NextEvent plan={plan} route={route} hour={hour} mile={truck.mile} />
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
        {weather ? `${level.label} risk` : NO_FORECAST}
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
      <NextEvent plan={plan} route={route} hour={hour} mile={truck.mile} />
    </>
  );
});

/**
 * The Truck card during Drive Route (spec: Playback): anchored beside the moving Truck on
 * the shared `AnchoredCard`, which follows the camera and flips sides to stay in view
 * without React renders. Only this card re-renders as the hour moves: its anchor in fine
 * steps, its text in 6-minute steps. It shows once the intro has settled.
 */
function TruckCard({ plan, route }: { plan: PlanResponse; route: PlanRoute }) {
  const anchorHour = usePlaybackStore((s) => step(s.hour, ANCHOR_STEP_H));
  const textHour = usePlaybackStore((s) => step(s.hour, TEXT_STEP_H));
  const reduced = usePrefersReducedMotion();
  const { lngLat } = truckAt(route, anchorHour);
  // It grows in from the Truck (the anchor's point, set by AnchoredCard) once the camera has
  // settled; `at` is dropped because the card mounts only then.
  const grow = { ...motionTransition(stepOf(DRIVE_START, "card"), reduced), delay: 0 };
  return (
    <AnchoredCard
      position={lngLat}
      gap={22}
      aria-label="Truck"
      data-testid="truck-card"
      className="pointer-events-none"
    >
      <motion.div
        className="max-w-[260px] min-w-[210px] rounded-[10px] border bg-card px-2.5 py-2 text-xs leading-snug text-card-foreground shadow-lg"
        style={{ transformOrigin: "inherit" }}
        initial={{ opacity: 0, scale: CARD_START_SCALE }}
        animate={{ opacity: 1, scale: 1, transition: grow }}
      >
        <TruckCardBody plan={plan} route={route} hour={textHour} />
      </motion.div>
    </AnchoredCard>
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

/** A live tag beside a truck in Play all: its Risk level and wind, or why it is parked. */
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

/** Play all's live tags, one per Truck, stepped like the Truck card's text. */
function LiveTags({ plan }: { plan: PlanResponse }) {
  const hour = usePlaybackStore((s) => step(s.hour, TEXT_STEP_H));
  return plan.routes.map((route, index) => (
    <LiveTag key={route.id} plan={plan} route={route} index={index} hour={hour} />
  ));
}

/**
 * What rides on the Trucks during playback, inside `<Map>` (MapShell's `mapOverlays`): the
 * Truck card beside the driven Truck once Drive Route's camera has settled, or a live tag
 * on every Truck for Play all.
 */
export function TruckOverlays({ plan }: { plan: PlanResponse }) {
  const phase = usePlaybackStore((s) => s.phase);
  const mode = usePlaybackStore((s) => s.mode);
  const routeId = usePlaybackStore((s) => s.routeId);
  // On a phone the Truck card's content sits in the compact dock (`TruckDockCard`).
  const phone = useIsPhone();
  if (mode === "all")
    return phase === "intro" || phase === "playing" ? <LiveTags plan={plan} /> : null;
  // The card grows in when the camera settles: not during the intro flight.
  if (phase !== "playing" || phone) return null;
  const route = plan.routes.find((r) => r.id === routeId);
  return route ? <TruckCard key={route.id} plan={plan} route={route} /> : null;
}

/**
 * Phone: the Truck card's content in the compact dock during Drive Route, instead of a card
 * that follows the Truck (spec: Phone layout). It shows from the start of the Drive, with
 * the same text in the same 6-minute steps; nothing when no Drive runs.
 */
export function TruckDockCard({ plan }: { plan: PlanResponse; variant: "phone" }) {
  const driving = usePlaybackStore((s) => s.mode === "one" && s.phase !== "idle");
  const routeId = usePlaybackStore((s) => s.routeId);
  const textHour = usePlaybackStore((s) => step(s.hour, TEXT_STEP_H));
  const route = driving ? plan.routes.find((r) => r.id === routeId) : undefined;
  if (!route) return null;
  return (
    <section
      aria-label="Truck"
      data-testid="truck-card"
      className="min-h-0 flex-1 overflow-hidden px-3 pt-1 pb-2 text-xs leading-snug"
    >
      <TruckCardBody plan={plan} route={route} hour={textHour} />
    </section>
  );
}
