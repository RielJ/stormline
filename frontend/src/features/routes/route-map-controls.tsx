import { CircleDot, Scan } from "lucide-react";

import type { PlanResponse } from "@/shared/api/types";
import { boundsOf } from "@/shared/map/bounds";
import { useMapCamera } from "@/shared/map/map-camera";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { Button } from "@/shared/ui/button";
import { Toggle } from "@/shared/ui/toggle";
import { setShowAllCheckpoints, useCheckpointView } from "@/features/checkpoints/select-checkpoint";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { useRevealDone } from "@/features/reveal/reveal-store";
import { cameraMotion, FOCUS_ROUTE, stepOf } from "@/features/routes/route-map-motion";
import { useViewedRoute } from "@/features/routes/use-route-focus";

type RouteMapControlsProps = {
  plan: PlanResponse;
};

/**
 * The map controls region of the Planned layout (contract C3), at the top of the map between
 * the side cards: **Focus Route**, which fits the camera to the selected Route, and the
 * **Show all Checkpoints** chip, which shows only while the selected Route's markers stand
 * apart on screen (`checkpointsDistinct`, measured by the Checkpoints' map overlay). Hidden
 * during a reveal and a playback.
 */
export function RouteMapControls({ plan }: RouteMapControlsProps) {
  const route = useViewedRoute(plan).route;
  const camera = useMapCamera();
  const reduced = usePrefersReducedMotion();
  const idle = usePlaybackStore((s) => s.phase === "idle");
  const revealed = useRevealDone();
  const distinct = useCheckpointView((s) => s.distinct);
  const showAll = useCheckpointView((s) => s.showAll);
  if (!idle || !revealed) return null;

  const focus = () => {
    const bounds = boundsOf(route.polyline);
    if (!bounds) return;
    void camera.fitBounds(bounds, {
      padding: camera.pads().idle,
      ...cameraMotion(stepOf(FOCUS_ROUTE, "camera"), reduced),
    });
  };

  return (
    <div
      role="group"
      aria-label="Map controls"
      className="pointer-events-none absolute top-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 *:pointer-events-auto"
    >
      <Button variant="outline" size="sm" className="bg-card shadow-sm" onClick={focus}>
        <Scan data-icon="inline-start" />
        Focus Route
      </Button>
      {distinct ? (
        <Toggle
          variant="outline"
          size="sm"
          className="bg-card shadow-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          pressed={showAll}
          onPressedChange={setShowAllCheckpoints}
        >
          <CircleDot data-icon="inline-start" />
          Show all Checkpoints
        </Toggle>
      ) : null}
    </div>
  );
}
