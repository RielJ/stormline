import { ChevronDown, ChevronRight, InfoIcon } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, type Transition } from "motion/react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useStore } from "zustand";

import type { PlanResponse, PlanRoute, RiskLevel } from "@/shared/api/types";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { selectCheckpoint } from "@/features/checkpoints/select-checkpoint";
import { worstCheckpointIndex } from "@/features/checkpoints/worst-checkpoint";
import { dayClock, departureMs } from "@/features/playback/playback-format";
import { JourneyList } from "@/features/recommendation/journey-list";
import { LevelMilesList, RiskExposureBar } from "@/features/recommendation/risk-exposure-bar";
import { leadingRouteLabel, type LeadingRouteLabel } from "@/features/recommendation/route-label";
import { routeReason } from "@/features/recommendation/route-reason";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { formatDuration, routeLabel } from "@/features/routes/route-format";
import { routeFocusStore } from "@/features/routes/use-route-focus";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { EASES } from "@/shared/motion/easing";
import { useUnits } from "@/shared/units/units-store";

type RouteDecisionCardProps = { plan: PlanResponse };

/** Motion (spec: Completed Trip plan motion). Durations live only here. */
const TAB_INDICATOR: Transition = { duration: 0.2, ease: EASES.inOut.bezier };
const PANEL_FADE: Transition = { duration: 0.15, ease: EASES.out.bezier };
const HEIGHT_MORPH: Transition = { duration: 0.25, ease: EASES.inOut.bezier };

/**
 * Animates its height to its content's, so a panel swap or **View full journey** morphs
 * instead of jumping. The content is measured, never scaled, so text does not stretch.
 * Reduced motion snaps.
 */
function HeightMorph({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  const reduced = usePrefersReducedMotion();

  useLayoutEffect(() => {
    const node = inner.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <motion.div
      initial={false}
      animate={{ height }}
      transition={reduced ? { duration: 0 } : HEIGHT_MORPH}
      className="relative overflow-hidden"
    >
      <div ref={inner}>{children}</div>
    </motion.div>
  );
}

/** The worst Risk level among a Route's Checkpoints; Unknown when it has none graded. */
function worstLevel(route: PlanRoute): RiskLevel {
  return route.checkpoints[worstCheckpointIndex(route.checkpoints)]?.risk_level ?? "unknown";
}

/** "26h 32m": the tab's short total time; its accessible name keeps the long form. */
function compactDuration(seconds: number): string {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours === 0 ? `${minutes}m` : `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

/**
 * The selected Route: the one picked in the Route focus store while the plan has it, else the
 * leading Route. With every Checkpoint Unknown the leading Route is the fastest one, which
 * need not be the Ranking's first, so this does not fall back to `viewedRoute`.
 */
function useSelectedIndex(plan: PlanResponse, leading: LeadingRouteLabel): number {
  const selectedId = useStore(routeFocusStore, (s) => s.selectedId);
  const index = plan.routes.findIndex((r) => r.id === selectedId);
  return index < 0 ? leading.index : index;
}

/**
 * The Route decision card (spec: Right Route decision card): one tab per Route, the leading
 * Route's tab marked with its label, and the selected Route's panel. Hovering a tab
 * highlights its Route on the map and never changes this card; a click selects it without
 * moving the camera.
 */
export function RouteDecisionCard({ plan }: RouteDecisionCardProps) {
  const leading = leadingRouteLabel(plan);
  const selected = useSelectedIndex(plan, leading);
  const route = plan.routes[selected] ?? leading.route;
  const baseId = useId();
  const tabId = (i: number) => `${baseId}-tab-${i}`;
  const panelId = `${baseId}-panel`;
  const fade = PANEL_FADES[usePrefersReducedMotion() ? "reduced" : "full"];

  return (
    <div className="flex flex-col gap-3">
      {plan.notice ? (
        <Alert>
          <InfoIcon />
          <AlertDescription>{plan.notice}</AlertDescription>
        </Alert>
      ) : null}
      <RouteTabs
        plan={plan}
        leading={leading}
        selected={selected}
        tabId={tabId}
        panelId={panelId}
      />
      <HeightMorph>
        {/* popLayout: the old panel fades out over the new one, so they cross-fade. */}
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={route.id}
            initial={fade.hidden}
            animate={fade.shown}
            exit={fade.hidden}
            transition={PANEL_FADE}
          >
            <RoutePanel plan={plan} route={route} id={panelId} labelledBy={tabId(selected)} />
          </motion.div>
        </AnimatePresence>
      </HeightMorph>
    </div>
  );
}

/**
 * The panel's cross-fade: 150 ms with a 2 px blur, or opacity alone with reduced motion. It
 * never delays focus: the tab takes focus at once and the new panel is interactive at once.
 */
const PANEL_FADES = {
  full: {
    hidden: { opacity: 0, filter: "blur(2px)" },
    shown: { opacity: 1, filter: "blur(0px)" },
  },
  reduced: { hidden: { opacity: 0 }, shown: { opacity: 1 } },
} as const;

type RouteTabsProps = {
  plan: PlanResponse;
  leading: LeadingRouteLabel;
  selected: number;
  tabId: (i: number) => string;
  panelId: string;
};

/**
 * One tab per Route, best first, with roving focus: ←/→ (and Home/End) move focus and select
 * at once, so focus never waits on anything.
 */
function RouteTabs({ plan, leading, selected, tabId, panelId }: RouteTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const units = useUnits();

  const select = (i: number) => {
    const route = plan.routes[i];
    if (route) routeFocusStore.select(plan, route.id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const count = plan.routes.length;
    const tabs = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const at = tabs.findIndex((tab) => tab === e.target);
    if (at < 0) return;
    const next =
      e.key === "ArrowRight"
        ? (at + 1) % count
        : e.key === "ArrowLeft"
          ? (at - 1 + count) % count
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? count - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    tabs[next]?.focus();
    select(next);
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Show route details"
      className="grid gap-1 rounded-[10px] border bg-muted/60 p-[3px]"
      style={{ gridTemplateColumns: `repeat(${plan.routes.length}, minmax(0, 1fr))` }}
      onKeyDown={onKeyDown}
      onMouseLeave={() => routeFocusStore.leave("switcher")}
    >
      {plan.routes.map((r, i) => {
        const worst = worstLevel(r);
        const { icon: Icon, label: worstLabel } = RISK_STYLES[worst];
        const isSelected = i === selected;
        const isLeading = i === leading.index;
        const marker = isLeading ? `, ${leading.text.toLowerCase()}` : "";
        return (
          <button
            key={r.id}
            id={tabId(i)}
            type="button"
            role="tab"
            aria-selected={isSelected}
            aria-controls={panelId}
            tabIndex={isSelected ? 0 : -1}
            aria-label={`${routeLabel(i)}${marker}, worst ${worstLabel}, ${formatDuration(r.total_time_s)} total, ${units.distance(r.distance_mi)}`}
            data-leading={isLeading || undefined}
            className="relative grid h-[50px] min-w-0 content-center justify-items-center gap-0.5 rounded-[7px] px-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground aria-selected:text-foreground"
            onClick={() => select(i)}
            // A pointer opens the Route summary beside the card; keyboard focus only highlights.
            onMouseEnter={(e) => {
              const card = e.currentTarget.closest("aside")?.getBoundingClientRect();
              routeFocusStore.hover({
                routeId: r.id,
                source: "switcher",
                anchor: {
                  kind: "page",
                  clientX: e.clientX,
                  clientY: e.clientY,
                  clear: card ? { left: card.left, right: card.right } : undefined,
                },
              });
            }}
            onFocus={() => routeFocusStore.hover({ routeId: r.id, source: "switcher" })}
            onBlur={() => routeFocusStore.leave("switcher")}
          >
            {isSelected ? (
              // One indicator shared by every tab: it slides to the selected one.
              <motion.span
                aria-hidden
                layoutId={`${tabId(0)}-indicator`}
                transition={TAB_INDICATOR}
                className="absolute inset-0 rounded-[7px] bg-card shadow-[inset_0_0_0_1px_var(--border)]"
              />
            ) : null}
            <span className="relative flex min-w-0 items-center gap-1.5">
              <b className="text-base leading-none font-bold text-foreground">
                {String.fromCharCode(65 + i)}
              </b>
              <Icon aria-hidden className="size-3.5" style={{ color: riskCssColor(worst) }} />
              <span className="truncate tabular-nums">{compactDuration(r.total_time_s)}</span>
            </span>
            {/* Every tab keeps the marker's line, so the leading one is no taller. */}
            <span
              className="relative max-w-full truncate text-[10.5px] leading-tight font-semibold text-primary"
              title={isLeading ? leading.text : undefined}
            >
              {isLeading ? leading.text : "\u00a0"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

type RoutePanelProps = {
  plan: PlanResponse;
  route: PlanRoute;
  id: string;
  labelledBy: string;
};

/**
 * The selected Route's panel, in the spec's order: the comparative reason, the figures, the
 * Risk exposure bar, Level miles, the worst condition, the key nodes and the full journey.
 */
function RoutePanel({ plan, route, id, labelledBy }: RoutePanelProps) {
  const units = useUnits();
  const [fullJourney, setFullJourney] = useState(false);
  const journeyId = useId();
  const departMs = departureMs(route);
  const worstIndex = worstCheckpointIndex(route.checkpoints);
  const worst = route.checkpoints[worstIndex];
  const reason = routeReason({ plan, routeId: route.id, system: units.system });
  // While the old panel fades out over the new one it is decoration: no role, id or test id,
  // and inert, so exactly one panel is ever the selected Route's.
  const present = useIsPresent();

  return (
    <section
      role={present ? "tabpanel" : undefined}
      id={present ? id : undefined}
      // Named by its tab, so the name starts with the Route letter ("Route B, worst …").
      aria-labelledby={present ? labelledBy : undefined}
      data-testid={present ? "route-detail" : undefined}
      aria-hidden={present ? undefined : true}
      inert={!present}
      className="grid gap-3"
    >
      <p className="text-[13px] leading-snug" data-testid={present ? "route-reason" : undefined}>
        {reason}
      </p>
      <dl className="m-0 grid grid-cols-3 gap-x-3 gap-y-2">
        <Stat term="Distance">{units.distance(route.distance_mi)}</Stat>
        <Stat term="Driving">{formatDuration(route.drive_time_s)}</Stat>
        <Stat term="Total">{formatDuration(route.total_time_s)}</Stat>
        <Stat term="Arrives">{dayClock(departMs, route.total_time_s / 3600, plan.timezone)}</Stat>
        <Stat term="Stops">{route.rest_stops.length}</Stat>
      </dl>
      <div className="grid gap-2">
        <RiskExposureBar levelMiles={route.summary.level_miles} />
        <LevelMilesList levelMiles={route.summary.level_miles} />
      </div>
      {worst ? (
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-[9px] border bg-muted/40 px-2.5 py-2 text-left text-[12.5px] transition-colors hover:border-slate-400"
          onClick={() => selectCheckpoint({ routeId: route.id, index: worstIndex })}
        >
          <LevelText level={worst.risk_level} />
          <span className="flex-1 text-muted-foreground tabular-nums">
            Worst checkpoint · {units.milepost(worst.distance_mi)} ·{" "}
            {dayClock(departMs, (Date.parse(worst.eta_utc) - departMs) / 3_600_000, plan.timezone)}
          </span>
          <ChevronRight aria-hidden className="size-[15px] text-slate-400" />
        </button>
      ) : null}
      <div className="grid gap-1">
        <JourneyList
          plan={plan}
          route={route}
          show={fullJourney ? "full" : "important"}
          id={journeyId}
        />
        <button
          type="button"
          aria-expanded={fullJourney}
          aria-controls={journeyId}
          className="flex items-center gap-1 self-start rounded-md px-1 py-1 text-[12.5px] font-semibold text-primary hover:underline"
          onClick={() => setFullJourney((open) => !open)}
        >
          View full journey
          <ChevronDown
            aria-hidden
            className="size-3.5 transition-transform data-open:rotate-180"
            data-open={fullJourney || undefined}
          />
        </button>
      </div>
    </section>
  );
}

function Stat({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-px">
      <dt className="text-[11.5px] leading-tight font-semibold tracking-wide text-muted-foreground">
        {term}
      </dt>
      <dd className="m-0 truncate text-[14px] font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

/** A Risk level as icon plus text, coloured as a third cue. */
function LevelText({ level }: { level: RiskLevel }) {
  const { icon: Icon, label } = RISK_STYLES[level];
  return (
    <span className="inline-flex items-center gap-1 font-semibold whitespace-nowrap">
      <Icon aria-hidden className="size-[13px]" style={{ color: riskCssColor(level) }} />
      {label}
    </span>
  );
}
