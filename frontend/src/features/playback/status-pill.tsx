import { X } from "lucide-react";

import type { PlanResponse } from "@/shared/api/types";
import { Button } from "@/shared/ui/button";
import { resting } from "@/features/playback/playback-speed";
import { usePlaybackStore, type PlaybackState } from "@/features/playback/playback-store";
import { truckAt } from "@/features/playback/truck-at";
import { formatDuration, routeLabel } from "@/features/routes/route-format";
import { useUnits } from "@/shared/units/units-store";

type StatusPillProps = {
  plan: PlanResponse;
  onExit: () => void;
};

/**
 * "Fast-forwarding rest" while every played Truck still on the road is parked for an Hours
 * of Service rest, which the playback speeds through; else null.
 */
function restNote(plan: PlanResponse, s: PlaybackState): string | null {
  if (s.phase !== "playing") return null;
  const played = s.mode === "one" ? plan.routes.filter((r) => r.id === s.routeId) : plan.routes;
  const trucks = played.map((route) => truckAt(route, s.hour).kind);
  if (!resting(trucks)) return null;
  return trucks.includes("off_duty") ? "Fast-forwarding off-duty rest" : "Fast-forwarding break";
}

/**
 * The status pill while a playback runs (v6 `.v6-cine`): what plays, Esc and ✕ to end it.
 * Shown from the intro until the camera is back at the overview.
 */
export function StatusPill({ plan, onExit }: StatusPillProps) {
  const active = usePlaybackStore((s) => s.phase !== "idle");
  const mode = usePlaybackStore((s) => s.mode);
  const routeId = usePlaybackStore((s) => s.routeId);
  const rest = usePlaybackStore((s) => restNote(plan, s));
  const units = useUnits();
  if (!active) return null;

  const index = plan.routes.findIndex((r) => r.id === routeId);
  const route = plan.routes[index];
  const [title, detail] =
    mode === "one" && route
      ? [
          `Driving ${routeLabel(index)}`,
          `${units.distance(route.distance_mi)} · ${formatDuration(route.total_time_s)}`,
        ]
      : [`Playing all ${plan.routes.length} routes`, "same departure, side by side"];

  return (
    <div className="pointer-events-none absolute inset-x-0 top-4 z-[22] flex justify-center px-3">
      <div
        data-testid="playback-pill"
        className="status-pill pointer-events-auto flex h-11 max-w-full items-center gap-2.5 rounded-xl border bg-card py-0 pr-1.5 pl-3.5 shadow-[var(--shadow-pop)]"
      >
        <span aria-hidden className="status-pill-dot size-2 flex-none rounded-full bg-red-600" />
        <span role="status" className="flex min-w-0 items-baseline gap-2 whitespace-nowrap">
          <b className="text-base font-bold">{title}</b>
          {rest ? (
            <span
              data-testid="playback-rest"
              className="truncate text-[13px] font-medium text-primary"
            >
              {rest}
            </span>
          ) : (
            <span className="truncate text-[13px] text-muted-foreground max-md:hidden">
              {detail}
            </span>
          )}
        </span>
        <kbd
          aria-hidden
          className="inline-grid h-5 min-w-5 place-items-center rounded-[5px] border bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground max-md:hidden"
        >
          Esc
        </kbd>
        <Button variant="ghost" size="icon" aria-label="Exit playback" onClick={onExit}>
          <X />
        </Button>
      </div>
    </div>
  );
}
