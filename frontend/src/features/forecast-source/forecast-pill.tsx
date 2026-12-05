import { useCallback, useEffect, useId, useState, type KeyboardEvent } from "react";
import { ChevronUp, CloudOff, CloudSun, RotateCw } from "lucide-react";
import { cn } from "cn";

import type { ForecastMeta } from "@/shared/api/types";
import { Button } from "@/shared/ui/button";
import { useDemoActive } from "@/features/demo-session/demo-session";
import { useTripStore } from "@/features/trip-form/trip-store";

import { forecastSummary } from "./forecast-summary";

/** How often the pill re-reads the clock: every second while expanded (its age counts up). */
const TICK_EXPANDED_MS = 1_000;
const TICK_COLLAPSED_MS = 30_000;

/**
 * The current time, re-read on a tick and on `refresh()`. Staleness only compares it with
 * the backend's `stale_at`, so a slow collapsed tick only delays **Update forecast**.
 */
function useClock(tickMs: number): [Date, () => void] {
  const [now, setNow] = useState(() => new Date());
  const refresh = useCallback(() => setNow(new Date()), []);
  useEffect(() => {
    const timer = window.setInterval(refresh, tickMs);
    // Coming back to the tab after a while reads the clock at once.
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [tickMs, refresh]);
  return [now, refresh];
}

/**
 * The floating forecast source pill above the dock (spec: Heatmap and forecast source).
 * Collapsed, a short source line; expanded, the providers, update age, coverage and when
 * the Trip plan was created. Once the backend's `stale_at` passes it offers **Update
 * forecast**, which re-submits the unchanged submitted Trip (`replanTrip`): the standard
 * Waiting state replaces the old Routes, and a failure offers Return to previous plan. A
 * demo session never offers it, and neither does a plan with no forecast data.
 */
export function ForecastPill({
  forecast,
  variant = "desktop",
}: {
  forecast: ForecastMeta;
  /** `desktop`: the floating pill above the dock. `phone`: a full-width row in the results sheet. */
  variant?: "desktop" | "phone";
}) {
  const [expanded, setExpanded] = useState(false);
  const [now, refresh] = useClock(expanded ? TICK_EXPANDED_MS : TICK_COLLAPSED_MS);
  const demo = useDemoActive();
  const panelId = useId();
  const summary = forecastSummary({ forecast, now });
  const canUpdate = summary.stale && !demo;
  const Icon = summary.kind === "unavailable" ? CloudOff : CloudSun;

  const toggle = () => {
    refresh();
    setExpanded((open) => !open);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || !expanded) return;
    event.stopPropagation();
    setExpanded(false);
    event.currentTarget.querySelector<HTMLElement>("[aria-expanded]")?.focus();
  };

  return (
    <section
      aria-label="Forecast source"
      onKeyDown={onKeyDown}
      className={
        variant === "phone"
          ? "flex w-full flex-col overflow-hidden rounded-xl border bg-card"
          : "floating-card flex w-fit max-w-[min(440px,calc(100vw-32px))] flex-col overflow-hidden"
      }
      style={variant === "phone" ? undefined : { borderRadius: 18 }}
    >
      {expanded ? (
        <div id={panelId} className="flex flex-col gap-1 border-b px-3.5 py-2.5 text-sm">
          <p className="text-pretty tabular-nums">
            {summary.parts.map((part, i) => (
              <span key={part}>
                {i > 0 ? (
                  <span aria-hidden className="px-1 text-muted-foreground">
                    ·
                  </span>
                ) : null}
                <span className={i === 0 ? "font-medium" : "text-muted-foreground"}>{part}</span>
              </span>
            ))}
          </p>
          {summary.kind === "unavailable" ? (
            <p className="text-xs text-pretty text-muted-foreground">
              No forecast reached this Trip&apos;s Checkpoints, so every Checkpoint is Unknown.
            </p>
          ) : demo ? (
            <p className="text-xs text-pretty text-muted-foreground">
              A demo replays a recorded forecast, so it never updates.
            </p>
          ) : summary.kind === "replay" ? (
            <p className="text-xs text-pretty text-muted-foreground">
              This Trip departs in the past, so its weather is model analysis (near-actual), not a
              forecast.
            </p>
          ) : summary.stale ? (
            <p className="text-xs text-pretty text-muted-foreground">
              This forecast is out of date.
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="flex items-center gap-1 p-1">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={expanded ? panelId : undefined}
          onClick={toggle}
          className="group inline-flex h-8 min-w-0 items-center gap-2 rounded-full pr-2.5 pl-2.5 text-left text-xs font-medium transition-[background-color] duration-150 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Icon
            aria-hidden
            className={cn(
              "size-4 flex-none",
              summary.kind === "unavailable" ? "text-muted-foreground" : "text-primary",
            )}
          />
          <span className="truncate">{summary.line}</span>
          <ChevronUp
            aria-hidden
            className="size-3.5 flex-none text-muted-foreground transition-transform duration-150 group-aria-expanded:rotate-180 motion-reduce:transition-none"
          />
        </button>
        {canUpdate ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="rounded-full"
            onClick={() => useTripStore.getState().replanTrip()}
          >
            <RotateCw data-icon="inline-start" />
            Update forecast
          </Button>
        ) : null}
      </div>
      {/* The source line, announced politely when it changes (out of date, a new plan). */}
      <p aria-live="polite" aria-atomic className="sr-only">
        {summary.line}
      </p>
    </section>
  );
}
