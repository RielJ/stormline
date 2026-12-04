import { ChevronDown, ChevronUp, Clock, MapPin, X } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { Marker } from "react-map-gl/maplibre";

import type { PlanResponse } from "@/shared/api/types";
import { Button } from "@/shared/ui/button";
import { useCheckpointDrawer } from "@/features/checkpoints/checkpoint-drawer-store";
import { formatEta } from "@/features/checkpoints/format-eta";
import { nearbyRange } from "@/features/checkpoints/worst-checkpoint";
import { dayClock, departureMs } from "@/features/playback/playback-format";
import { useUnits } from "@/shared/units/units-store";
import { clampHour, MAX_SLIDER_HOUR, wholeHour } from "@/features/playback/playback-hour";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { RiskDetails } from "@/features/risk/risk-details";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";

/** The drawer's Route and Checkpoint, or null when closed or gone from the plan. */
function useDrawerCheckpoint(plan: PlanResponse) {
  const target = useCheckpointDrawer((s) => s.target);
  if (!target) return null;
  const route = plan.routes.find((r) => r.id === target.routeId);
  const index = route ? Math.max(0, Math.min(route.checkpoints.length - 1, target.index)) : -1;
  const checkpoint = route?.checkpoints[index];
  return route && checkpoint ? { route, index, checkpoint } : null;
}

/**
 * The Checkpoint drawer (v6 `openDrawer`/`drawDrawer`): one Checkpoint's full detail, the
 * three before and after it, ↑/↓ to step, and a button that moves the slider to its ETA.
 * Esc or ✕ closes it and focus returns to whatever opened it. It closes when a playback
 * starts and does not open during one.
 */
export function CheckpointDrawer({ plan }: { plan: PlanResponse }) {
  const shown = useDrawerCheckpoint(plan);
  const show = useCheckpointDrawer((s) => s.show);
  const close = useCheckpointDrawer((s) => s.close);
  const phase = usePlaybackStore((s) => s.phase);
  const units = useUnits();
  const ref = useRef<HTMLElement>(null);
  const open = shown !== null;

  useEffect(() => {
    if (phase !== "idle" && useCheckpointDrawer.getState().target) close();
  }, [phase, close]);

  // A Trip plan without that Route any more closes the drawer.
  useEffect(() => {
    if (!open && useCheckpointDrawer.getState().target) close();
  }, [open, close]);

  // Focus follows the shown row, so ↑/↓ keeps working (v6 `drawDrawer(true)`).
  const index = shown?.index;
  useEffect(() => {
    if (index === undefined) return;
    const row = ref.current?.querySelector<HTMLElement>("[aria-current=true]");
    (row ?? ref.current)?.focus({ preventScroll: true });
  }, [index]);

  if (!shown) return null;
  const { route, checkpoint } = shown;
  const departMs = departureMs(route);
  const routeIndex = plan.routes.indexOf(route);
  const letter = String.fromCharCode(65 + routeIndex);
  const etaH = (Date.parse(checkpoint.eta_utc) - departMs) / 3_600_000;
  const { lo, hi } = nearbyRange(shown.index, route.checkpoints.length);
  const near = route.checkpoints.slice(lo, hi + 1).map((cp, i) => ({ cp, k: lo + i }));

  const dismiss = () => {
    const back = useCheckpointDrawer.getState().returnTo;
    close();
    const fallback = document.querySelector<HTMLElement>("[aria-keyshortcuts='/']");
    const target = back?.isConnected ? back : fallback;
    target?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      dismiss();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const k = shown.index + (e.key === "ArrowUp" ? -1 : 1);
      if (k >= 0 && k < route.checkpoints.length) show(k);
    }
  };

  return (
    <section
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-label="Checkpoint detail"
      tabIndex={-1}
      data-testid="checkpoint-drawer"
      className="floating-card absolute top-3 right-3 z-30 flex w-[min(360px,calc(100%-24px))] flex-col outline-none max-md:inset-x-2 max-md:w-auto"
      style={{ bottom: "calc(var(--dock-reach) + 12px)" }}
      onKeyDown={onKeyDown}
    >
      <div className="flex flex-none items-center justify-between gap-2 border-b py-2 pr-2 pl-4">
        <h2 className="flex items-center gap-2 text-[17px] font-bold">
          <MapPin aria-hidden className="size-4 text-primary" />
          Checkpoint · Route {letter}
        </h2>
        <Button variant="ghost" size="icon" aria-label="Close checkpoint detail" onClick={dismiss}>
          <X />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto overscroll-contain p-4 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium tabular-nums">{units.milepost(checkpoint.distance_mi)}</span>
          <LevelLabel level={checkpoint.risk_level} />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">ETA</dt>
          <dd className="font-semibold">
            {formatEta({ etaUtc: checkpoint.eta_utc, timeZone: plan.timezone })}
          </dd>
          <dt className="text-muted-foreground">Covers</dt>
          <dd>{checkpoint.owned_mi.toFixed(1)} mi</dd>
        </dl>
        <RiskDetails checkpoint={checkpoint} />
        <Button
          variant="outline"
          className="w-full"
          disabled={etaH > MAX_SLIDER_HOUR}
          onClick={() => usePlaybackStore.getState().setHour(wholeHour(clampHour(etaH)))}
        >
          <Clock data-icon="inline-start" />
          Show this hour on the timeline
        </Button>
        <div className="mt-2 flex items-center justify-between">
          <h3 id="nearby-checkpoints" className="text-sm font-bold">
            Nearby checkpoints
          </h3>
          <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
            <kbd className="inline-grid size-5 place-items-center rounded-[5px] border bg-muted">
              <ChevronUp aria-label="Up arrow" className="size-3" />
            </kbd>
            <kbd className="inline-grid size-5 place-items-center rounded-[5px] border bg-muted">
              <ChevronDown aria-label="Down arrow" className="size-3" />
            </kbd>
            to step
          </span>
        </div>
        <ol aria-labelledby="nearby-checkpoints" className="m-0 grid list-none gap-0.5 p-0">
          {near.map(({ cp, k }) => (
            <li key={k}>
              <button
                type="button"
                aria-current={k === shown.index ? "true" : undefined}
                className="grid h-[34px] w-full grid-cols-[1fr_auto_auto] items-center gap-2.5 rounded-lg px-2.5 text-left text-[12.5px] text-muted-foreground transition-colors hover:bg-muted aria-[current=true]:bg-muted aria-[current=true]:text-foreground aria-[current=true]:shadow-[inset_0_0_0_1px_var(--primary)]"
                onClick={() => show(k)}
              >
                <LevelLabel level={cp.risk_level} />
                <span className="tabular-nums">{units.milepost(cp.distance_mi)}</span>
                <span className="tabular-nums">
                  {dayClock(
                    departMs,
                    (Date.parse(cp.eta_utc) - departMs) / 3_600_000,
                    plan.timezone,
                  )}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="m-0 text-xs text-muted-foreground tabular-nums">
          Checkpoint {shown.index + 1} of {route.checkpoints.length}
        </p>
      </div>
    </section>
  );
}

/** A Risk level as icon plus text (story 59), the icon in the level's colour. */
function LevelLabel({
  level,
}: {
  level: PlanResponse["routes"][number]["checkpoints"][number]["risk_level"];
}) {
  const { icon: Icon, label } = RISK_STYLES[level];
  return (
    <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
      <Icon aria-hidden className="size-3.5" style={{ color: riskCssColor(level) }} />
      {label}
    </span>
  );
}

/** The ring around the drawer's Checkpoint on the map (v6 `.v2-ring`); inside `<Map>`. */
export function CheckpointRing({ plan }: { plan: PlanResponse }) {
  const shown = useDrawerCheckpoint(plan);
  if (!shown) return null;
  const [longitude, latitude] = shown.checkpoint.position;
  return (
    <Marker longitude={longitude} latitude={latitude}>
      <span
        aria-hidden
        className="pointer-events-none block size-6 rounded-full"
        style={{
          boxShadow: `0 0 0 2px #fff, 0 0 0 4px ${riskCssColor(shown.checkpoint.risk_level)}`,
        }}
      />
    </Marker>
  );
}
