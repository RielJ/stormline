import { ChevronRight, InfoIcon } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

import type { PlanResponse, PlanRoute, RiskLevel } from "@/shared/api/types";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { useCheckpointDrawer } from "@/features/checkpoints/checkpoint-drawer-store";
import { worstCheckpointIndex } from "@/features/checkpoints/worst-checkpoint";
import { dayClock, departureMs } from "@/features/playback/playback-format";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { NoSafeRouteBanner } from "@/features/recommendation/no-safe-route-banner";
import { RecommendationReason } from "@/features/recommendation/recommendation-reason";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { RouteTotalTime } from "@/features/rest-stops/route-total-time";
import { formatDuration, routeLabel } from "@/features/routes/route-format";
import { useUnits } from "@/shared/units/units-store";
import { RouteLetter } from "@/features/routes/route-letter";
import { RouteSummary } from "@/features/routes/route-summary";
import { useTripStore, useViewedRoute } from "@/features/trip-form/trip-store";

type RecommendationCardProps = { plan: PlanResponse };

/**
 * The Recommendation card (v6 `drawReco`): the Recommended route and why, a switcher over
 * every Route, and the shown Route's stats, Level miles and worst Checkpoint.
 */
export function RecommendationCard({ plan }: RecommendationCardProps) {
  const { recommendation } = plan;
  const recIndex = Math.max(
    0,
    plan.routes.findIndex((r) => r.id === recommendation.route_id),
  );
  const { route, index } = useViewedRoute(plan);

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2.5">
        <RouteLetter index={recIndex} recommended large />
        <div className="grid min-w-0 flex-1">
          <h2 className="text-xl leading-tight font-bold">Take {routeLabel(recIndex)}</h2>
          <span className="truncate text-[12.5px] text-muted-foreground">Recommended route</span>
        </div>
      </div>
      <div className="mt-2.5 mb-3 text-sm [&_p]:text-sm [&_p]:text-foreground">
        <RecommendationReason recommendation={recommendation} />
      </div>
      {recommendation.all_no_travel ? (
        <div className="mb-3">
          <NoSafeRouteBanner />
        </div>
      ) : null}
      {plan.notice ? (
        <Alert className="mb-3">
          <InfoIcon />
          <AlertDescription>{plan.notice}</AlertDescription>
        </Alert>
      ) : null}
      <RouteSwitcher plan={plan} shownId={route.id} />
      <RouteDetail plan={plan} route={route} index={index} />
    </div>
  );
}

/** One button per Route (v6 `.v2-switcher`); ←/→ move between them. */
function RouteSwitcher({ plan, shownId }: { plan: PlanResponse; shownId: string }) {
  const setSelected = useTripStore((s) => s.setSelectedRouteId);
  const setHovered = useTripStore((s) => s.setHoveredRouteId);
  const groupRef = useRef<HTMLDivElement>(null);
  const units = useUnits();
  const recId = plan.recommendation.route_id;

  const select = (id: string) => {
    if (usePlaybackStore.getState().phase !== "idle") return;
    setSelected(id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const buttons = [...(groupRef.current?.querySelectorAll("button") ?? [])];
    const at = buttons.indexOf(e.target as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    const next =
      buttons[(at + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
    next?.focus();
  };

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label="Show route details"
      className="grid gap-1 rounded-[10px] border bg-muted/60 p-[3px]"
      style={{ gridTemplateColumns: `repeat(${plan.routes.length}, minmax(0, 1fr))` }}
      onKeyDown={onKeyDown}
      onMouseLeave={() => setHovered(null)}
    >
      {plan.routes.map((r, i) => {
        const worst = r.checkpoints[worstCheckpointIndex(r.checkpoints)]?.risk_level ?? "unknown";
        const { icon: Icon, label: worstLabel } = RISK_STYLES[worst];
        const pressed = r.id === shownId;
        return (
          <button
            key={r.id}
            type="button"
            aria-pressed={pressed}
            aria-label={`${routeLabel(i)}${r.id === recId ? ", recommended" : ""}, worst ${worstLabel}, ${formatDuration(r.total_time_s)}, ${units.distance(r.distance_mi)}`}
            className="flex h-[34px] items-center justify-center gap-1.5 min-w-0 rounded-[7px] px-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-[inset_0_0_0_1px_var(--border)]"
            onClick={() => select(r.id)}
            onMouseEnter={() => setHovered(r.id)}
            onFocus={() => setHovered(r.id)}
            onBlur={() => setHovered(null)}
          >
            <b className="text-base leading-none font-bold text-foreground">
              {String.fromCharCode(65 + i)}
            </b>
            <Icon aria-hidden className="size-3.5" style={{ color: riskCssColor(worst) }} />
            <span className="truncate tabular-nums">{compactDuration(r.total_time_s)}</span>
          </button>
        );
      })}
    </div>
  );
}

type RouteDetailProps = { plan: PlanResponse; route: PlanRoute; index: number };

/** The shown Route: stats, Level miles and its worst Checkpoint (opens the drawer). */
function RouteDetail({ plan, route, index }: RouteDetailProps) {
  const recommended = route.id === plan.recommendation.route_id;
  const departMs = departureMs(route);
  const totalH = route.total_time_s / 3600;
  const worstIndex = worstCheckpointIndex(route.checkpoints);
  const worst = route.checkpoints[worstIndex];
  const openDrawer = useCheckpointDrawer((s) => s.open);
  const units = useUnits();

  return (
    <section
      data-testid="route-detail"
      aria-label={`${routeLabel(index)}: ${units.distance(route.distance_mi)}, ${formatDuration(route.drive_time_s)} driving`}
      className="mt-3 grid gap-2.5"
    >
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <strong className="flex items-center gap-2 text-[15px] leading-tight font-bold">
          {routeLabel(index)}
          {recommended ? <Badge>Recommended</Badge> : null}
        </strong>
        <span className="text-xs text-muted-foreground">
          Rank {index + 1} of {plan.routes.length}
        </span>
      </div>
      <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-2">
        <Stat term="Distance">{units.distance(route.distance_mi)}</Stat>
        <Stat term="Driving">{formatDuration(route.drive_time_s)}</Stat>
        <Stat term="Arrives">{dayClock(departMs, totalH, plan.timezone)}</Stat>
      </dl>
      <RouteTotalTime route={route} />
      <RouteSummary summary={route.summary} />
      {worst ? (
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-[9px] border bg-muted/40 px-2.5 py-2 text-left text-[12.5px] transition-colors hover:border-slate-400"
          onClick={() => openDrawer({ routeId: route.id, index: worstIndex })}
        >
          <WorstLevel level={worst.risk_level} />
          <span className="flex-1 text-muted-foreground tabular-nums">
            Worst checkpoint · {units.milepost(worst.distance_mi)} ·{" "}
            {dayClock(departMs, (Date.parse(worst.eta_utc) - departMs) / 3_600_000, plan.timezone)}
          </span>
          <ChevronRight aria-hidden className="size-[15px] text-slate-400" />
        </button>
      ) : null}
    </section>
  );
}

function Stat({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid gap-px">
      <dt className="text-[11.5px] leading-tight font-semibold tracking-wide text-muted-foreground">
        {term}
      </dt>
      <dd className="m-0 text-[15px] font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

/** A Risk level as icon plus text (story 59), coloured as a third cue. */
export function WorstLevel({ level }: { level: RiskLevel }) {
  const { icon: Icon, label } = RISK_STYLES[level];
  return (
    <span className="inline-flex items-center gap-1 font-semibold whitespace-nowrap">
      <Icon aria-hidden className="size-[13px]" style={{ color: riskCssColor(level) }} />
      {label}
    </span>
  );
}

/** "26h 32m": the switcher's short total time; the button's label keeps the long form. */
function compactDuration(seconds: number): string {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours === 0 ? `${minutes}m` : `${hours}h ${String(minutes).padStart(2, "0")}m`;
}
