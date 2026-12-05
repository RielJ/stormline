import type { Checkpoint } from "@/shared/api/types";
import { useUnits } from "@/shared/units/units-store";
import { formatEta } from "@/features/checkpoints/format-eta";
import { useHoveredCheckpoint } from "@/features/checkpoints/hovered-checkpoint";
import { RiskDetails } from "@/features/risk/risk-details";
import { routeLabel } from "@/features/routes/route-format";
import { riskStyle } from "@/features/risk/risk-style";

const OFFSET_PX = 12;

/** Tooltip for the hovered Checkpoint, rendered by the page over the map. */
export function CheckpointTooltip() {
  const hovered = useHoveredCheckpoint((s) => s.hovered);
  if (!hovered) return null;

  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute w-64 rounded-md border bg-popover p-3 text-popover-foreground shadow-md"
      style={{ left: hovered.x + OFFSET_PX, top: hovered.y + OFFSET_PX }}
    >
      <CheckpointTooltipBody
        checkpoint={hovered.checkpoint}
        routeIndex={hovered.routeIndex}
        timeZone={hovered.timeZone}
      />
    </div>
  );
}

type CheckpointTooltipBodyProps = {
  checkpoint: Checkpoint;
  /** The Route's rank in the plan; the tooltip names it by its letter ("Route A"). */
  routeIndex: number;
  /** The origin's IANA zone; the ETA shows in it. */
  timeZone: string;
};

/** The tooltip body for one Checkpoint; RiskDetails (ticket 04) renders inside it. */
export function CheckpointTooltipBody({
  checkpoint,
  routeIndex,
  timeZone,
}: CheckpointTooltipBodyProps) {
  const style = riskStyle(checkpoint);
  const Icon = style.icon;
  const units = useUnits();

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          {routeLabel(routeIndex)} · {units.milepost(checkpoint.distance_mi)}
        </span>
        <span className="flex items-center gap-1 text-muted-foreground">
          <Icon aria-hidden className="size-4" />
          {style.label}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">ETA</dt>
        <dd>{formatEta({ etaUtc: checkpoint.eta_utc, timeZone })}</dd>
        <dt className="text-muted-foreground">Covers</dt>
        <dd>{units.levelDistance(checkpoint.owned_mi)}</dd>
      </dl>
      <RiskDetails checkpoint={checkpoint} />
    </div>
  );
}
