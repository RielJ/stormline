import { InfoIcon } from "lucide-react";
import { useEffect } from "react";

import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { RouteTotalTime } from "@/features/rest-stops/route-total-time";
import { formatDistanceMi, formatDuration, routeLabel } from "@/features/routes/route-format";
import { useTripStore } from "@/features/trip-form/trip-store";

type RouteCardProps = {
  route: PlanRoute;
  label: string;
  recommended: boolean;
};

function RouteCard({ route, label, recommended }: RouteCardProps) {
  const setHoveredRouteId = useTripStore((s) => s.setHoveredRouteId);
  const hovered = useTripStore((s) => s.hoveredRouteId === route.id);

  // A card that unmounts under the pointer never gets mouseleave; drop its highlight.
  useEffect(
    () => () => {
      if (useTripStore.getState().hoveredRouteId === route.id) setHoveredRouteId(null);
    },
    [route.id, setHoveredRouteId],
  );

  const highlight = () => setHoveredRouteId(route.id);
  const unhighlight = () => setHoveredRouteId(null);

  return (
    <Card
      size="sm"
      tabIndex={0}
      aria-label={`${label}: ${formatDistanceMi(route.distance_mi)}, ${formatDuration(route.drive_time_s)} driving`}
      data-hovered={hovered || undefined}
      className="outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring data-hovered:ring-2 data-hovered:ring-primary"
      onMouseEnter={highlight}
      onMouseLeave={unhighlight}
      onFocus={highlight}
      onBlur={unhighlight}
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {label}
          {recommended ? <Badge>Recommended</Badge> : null}
        </CardTitle>
        <CardDescription className="flex flex-wrap gap-x-3 tabular-nums">
          <span>{formatDistanceMi(route.distance_mi)}</span>
          <span>{formatDuration(route.drive_time_s)} driving</span>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <RouteTotalTime route={route} />
      </CardContent>
    </Card>
  );
}

/** One card per Route, best first, plus the plan's notice (e.g. fewer than 3 Routes). */
export function RouteCards({ plan }: { plan: PlanResponse }) {
  return (
    <section aria-label="Routes" className="flex flex-col gap-3">
      {plan.notice ? (
        <Alert>
          <InfoIcon />
          <AlertDescription>{plan.notice}</AlertDescription>
        </Alert>
      ) : null}
      {plan.routes.map((route, index) => (
        <RouteCard
          key={route.id}
          route={route}
          label={routeLabel(index)}
          recommended={route.id === plan.recommendation.route_id}
        />
      ))}
    </section>
  );
}
