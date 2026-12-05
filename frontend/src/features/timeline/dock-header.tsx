import { ChevronDown, CloudOff, Info, Layers, LoaderCircle, RotateCw } from "lucide-react";

import type { HeatmapResponse, PlanResponse, PlanRoute, RiskLevel } from "@/shared/api/types";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { useRiskZonesToggle } from "@/features/heatmap/risk-zones-toggle";
import {
  CameraViewControl,
  PlaybackControls,
  SpeedControl,
  type PlaybackHandle,
} from "@/features/playback/playback-controls";
import { dayClock, departureMs, formatHours } from "@/features/playback/playback-format";
import { MAX_SLIDER_HOUR, wholeHour } from "@/features/playback/playback-hour";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";

/** Levels in the key and in a lane's spoken summary, mildest first (v6 `C.LEVELS`). */
export const KEY_LEVELS = [
  "low",
  "moderate",
  "high",
  "severe",
  "no_travel",
  "unknown",
] as const satisfies readonly RiskLevel[];

/** The Heatmap request as the dock shows it. */
export type HeatmapState = {
  heatmap: HeatmapResponse | undefined;
  isPending: boolean;
  isError: boolean;
  /** A retry is in flight. */
  retrying: boolean;
  onRetry: () => void;
};

type DockHeaderProps = {
  plan: PlanResponse;
  heatmap: HeatmapState;
  session: PlaybackHandle;
  viewed: { route: PlanRoute; index: number };
  compact: boolean;
  /** The lanes are folded away: only this control bar shows. */
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** The id of the lanes the collapse button folds. */
  boardId: string;
};

/**
 * The dock's control bar (v6 `drawDock` head): playback, speed and camera view; the shared
 * forecast hour; the Heatmap's loading and failure states with Retry Heatmap; the Risk zones
 * toggle and the Risk level key; and the button that collapses the dock to this bar.
 */
export function DockHeader({
  plan,
  heatmap,
  session,
  viewed,
  compact,
  collapsed,
  onToggleCollapsed,
  boardId,
}: DockHeaderProps) {
  const longest = Math.max(...plan.routes.map((r) => r.total_time_s / 3600));
  const ready = heatmap.heatmap !== undefined;
  return (
    <div
      className={cn(
        "flex flex-none items-center gap-3 overflow-hidden px-3",
        compact ? "h-10 gap-1.5 px-2" : "h-[50px]",
      )}
    >
      <PlaybackControls
        session={session}
        route={viewed.route}
        index={viewed.index}
        // Playback waits for the first Heatmap frame (spec: Map reveal).
        disabled={!ready}
        compact={compact}
      />
      {compact ? null : (
        <>
          <SpeedControl />
          <CameraViewControl />
        </>
      )}
      <Readout plan={plan} compact={compact} />
      <HeatState heatmap={heatmap} compact={compact} />
      {longest > MAX_SLIDER_HOUR && !compact ? <LongTripNote hours={longest} /> : null}
      <div className="ml-auto flex min-w-0 items-center gap-3">
        {ready && !compact ? <RiskZonesToggle /> : null}
        {compact || heatmap.isError ? null : <RiskKey />}
      </div>
      {compact ? null : (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-expanded={!collapsed}
          aria-controls={boardId}
          aria-label={collapsed ? "Expand timeline" : "Collapse timeline"}
          title={collapsed ? "Expand timeline" : "Collapse timeline"}
          className="flex-none"
          onClick={onToggleCollapsed}
        >
          <ChevronDown
            className={cn("transition-transform duration-200", collapsed && "rotate-180")}
          />
        </Button>
      )}
    </div>
  );
}

/** "+12 h · Thu 8 PM": the shared forecast hour and its local clock time. */
function Readout({ plan, compact }: { plan: PlanResponse; compact: boolean }) {
  const hour = usePlaybackStore((s) => wholeHour(s.hour));
  const first = plan.routes[0];
  const clock = first ? dayClock(departureMs(first), hour, plan.timezone) : "";
  return (
    <div
      aria-hidden
      className={cn(
        "flex flex-none items-baseline gap-2 whitespace-nowrap tabular-nums",
        compact && "min-w-0 flex-shrink text-sm",
      )}
    >
      <span>
        <span className="text-muted-foreground max-[1440px]:sr-only">Heatmap </span>
        <b className={cn("font-bold", compact ? "text-base" : "text-xl leading-none")}>+{hour} h</b>
      </span>
      <span className="font-medium text-muted-foreground">{clock}</span>
    </div>
  );
}

/**
 * The Heatmap's state: loading risk zones while it is on its way, and if it failed, one
 * compact alert with Retry Heatmap (the only Heatmap retry in the app). Playback stays
 * unavailable until a Heatmap frame exists.
 */
function HeatState({ heatmap, compact }: { heatmap: HeatmapState; compact: boolean }) {
  if (heatmap.isError) {
    return (
      <div
        role="alert"
        data-testid="heatmap-failure"
        className="flex flex-none items-center gap-2 text-[13px] whitespace-nowrap"
      >
        <CloudOff aria-hidden className="size-4 flex-none text-muted-foreground" />
        <span className={cn(compact && "sr-only")}>Heatmap unavailable. Playback needs it.</span>
        <Button variant="outline" size="sm" disabled={heatmap.retrying} onClick={heatmap.onRetry}>
          <RotateCw
            data-icon="inline-start"
            className={heatmap.retrying ? "animate-spin motion-reduce:animate-none" : undefined}
          />
          Retry Heatmap
        </Button>
      </div>
    );
  }
  if (heatmap.isPending || !heatmap.heatmap) {
    return (
      <div
        role="status"
        aria-label="Loading Heatmap"
        className="flex flex-none items-center gap-1.5 text-[12.5px] whitespace-nowrap text-muted-foreground"
      >
        <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
        <span className={cn(compact && "sr-only")}>Loading risk zones…</span>
      </div>
    );
  }
  return null;
}

/** For Trips longer than the slider: it covers only the first 48 hours. */
function LongTripNote({ hours }: { hours: number }) {
  const text = `Trip runs ${formatHours(hours)}; playback stops at ${MAX_SLIDER_HOUR} h.`;
  return (
    <p
      title={text}
      className="flex min-w-0 items-center gap-1.5 text-[12.5px] whitespace-nowrap text-muted-foreground"
    >
      <Info aria-hidden className="size-3.5 flex-none" />
      <span className="truncate max-[1440px]:sr-only">{text}</span>
    </p>
  );
}

/** Shows or hides the Heatmap's risk zones on the map; on by default. */
function RiskZonesToggle() {
  const shown = useRiskZonesToggle((s) => s.shown);
  const setShown = useRiskZonesToggle((s) => s.setShown);
  return (
    <Button
      variant="outline"
      size="sm"
      aria-pressed={shown}
      className="flex-none aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary"
      onClick={() => setShown(!shown)}
    >
      <Layers data-icon="inline-start" />
      Risk zones
    </Button>
  );
}

/** Each Risk level as icon plus text, and the night shading (narrow screens keep the levels). */
function RiskKey() {
  return (
    <ul
      aria-label="Risk level key"
      className="flex min-w-0 gap-3 overflow-hidden text-xs whitespace-nowrap text-muted-foreground max-[1100px]:hidden"
    >
      {KEY_LEVELS.map((level) => {
        const { icon: Icon, label } = RISK_STYLES[level];
        return (
          <li
            key={level}
            className={cn(
              "inline-flex items-center gap-1",
              level === "unknown" && "max-[1440px]:hidden",
            )}
          >
            <Icon aria-hidden className="size-3.5" style={{ color: riskCssColor(level) }} />
            {label}
          </li>
        );
      })}
      <li className="inline-flex items-center gap-1 max-[1440px]:hidden">
        <i
          aria-hidden
          className="h-2.5 w-3.5 rounded-[2px] bg-slate-900/12 shadow-[inset_0_0_0_1px_var(--border)]"
        />
        Night
      </li>
    </ul>
  );
}
