import { formatEta } from "@/features/checkpoints/format-eta";
import { useHoveredRestStop } from "@/features/rest-stops/hovered-rest-stop";
import { REST_STOP_STYLES } from "@/features/rest-stops/rest-stop-style";
import { formatDuration } from "@/features/routes/route-format";

const OFFSET_PX = 12;

/** Tooltip for the hovered Rest stop pin, rendered by the page over the map. */
export function RestStopTooltip() {
  const hovered = useHoveredRestStop((s) => s.hovered);
  if (!hovered) return null;

  const { restStop, routeLabel, timeZone } = hovered;
  const style = REST_STOP_STYLES[restStop.kind];
  const Icon = style.icon;
  const durationS = (Date.parse(restStop.end_utc) - Date.parse(restStop.start_utc)) / 1000;

  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute w-64 rounded-md border bg-popover p-3 text-sm text-popover-foreground shadow-md"
      style={{ left: hovered.x + OFFSET_PX, top: hovered.y + OFFSET_PX }}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 font-medium">
            <Icon aria-hidden className="size-4" />
            {style.label}
          </span>
          <span className="text-muted-foreground">{routeLabel}</span>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Starts</dt>
          <dd>{formatEta({ etaUtc: restStop.start_utc, timeZone })}</dd>
          <dt className="text-muted-foreground">Ends</dt>
          <dd>{formatEta({ etaUtc: restStop.end_utc, timeZone })}</dd>
          <dt className="text-muted-foreground">Rest</dt>
          <dd>{formatDuration(durationS)}</dd>
        </dl>
      </div>
    </div>
  );
}
