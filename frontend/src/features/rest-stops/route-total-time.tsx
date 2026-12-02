import type { PlanRoute } from "@/shared/api/types";
import { formatDuration } from "@/features/routes/route-format";

function countLabel({ count, one, many }: { count: number; one: string; many: string }): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A Route's total time including Rest stops, shown on its card. */
export function RouteTotalTime({ route }: { route: PlanRoute }) {
  const breaks = route.rest_stops.filter((s) => s.kind === "break").length;
  const offDuty = route.rest_stops.length - breaks;
  const restS = route.total_time_s - route.drive_time_s;

  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <p className="font-medium tabular-nums">{formatDuration(route.total_time_s)} total</p>
      <p className="text-muted-foreground tabular-nums">
        {route.rest_stops.length === 0
          ? "No Rest stops"
          : [
              `${formatDuration(restS)} rest`,
              breaks > 0 ? countLabel({ count: breaks, one: "Break", many: "Breaks" }) : null,
              offDuty > 0
                ? countLabel({ count: offDuty, one: "Off-duty period", many: "Off-duty periods" })
                : null,
            ]
              .filter((part) => part !== null)
              .join(" · ")}
      </p>
    </div>
  );
}
