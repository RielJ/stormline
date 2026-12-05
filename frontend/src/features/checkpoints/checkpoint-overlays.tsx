import { useEffect } from "react";
import { useMap } from "react-map-gl/maplibre";

import type { PlanResponse } from "@/shared/api/types";
import { useMapCamera } from "@/shared/map/map-camera";
import { usePointerLeavesMap } from "@/shared/map/use-pointer-leaves-map";
import { CheckpointCard } from "@/features/checkpoints/checkpoint-card";
import { CheckpointTooltip } from "@/features/checkpoints/checkpoint-tooltip";
import { checkpointsDistinct } from "@/features/checkpoints/checkpoint-visibility";
import { useHoveredCheckpoint } from "@/features/checkpoints/hovered-checkpoint";
import {
  resetCheckpointView,
  setCheckpointsDistinct,
} from "@/features/checkpoints/select-checkpoint";
import { useViewedRoute } from "@/features/routes/use-route-focus";

/** The Checkpoints' overlays over the map: the hover tooltip. */
export function CheckpointOverlays(_props: { plan: PlanResponse | undefined }) {
  return <CheckpointTooltip />;
}

/**
 * Measures, on every camera move, whether the selected Route's Checkpoint markers stand
 * apart on screen inside the visible map area (`checkpointsDistinct`), and stores the answer
 * only when it changes, so the chip shows or hides with no React render per frame.
 */
function useCheckpointSpacing(plan: PlanResponse) {
  const map = useMap().current?.getMap();
  const camera = useMapCamera();
  const route = useViewedRoute(plan).route;
  useEffect(() => {
    if (!map) return;
    const measure = () => {
      const pad = camera.pads().idle;
      const container = map.getContainer();
      const size = {
        width: container.clientWidth - pad.left - pad.right,
        height: container.clientHeight - pad.top - pad.bottom,
      };
      const points = route.checkpoints.map((cp) => {
        const p = map.project(cp.position);
        return { x: p.x - pad.left, y: p.y - pad.top };
      });
      setCheckpointsDistinct(checkpointsDistinct({ points, size }));
    };
    measure();
    map.on("move", measure);
    map.on("resize", measure);
    return () => {
      map.off("move", measure);
      map.off("resize", measure);
    };
  }, [map, camera, route]);
}

/**
 * The Checkpoints' overlays inside `<Map>` (MapShell's `mapOverlays`): the anchored
 * Checkpoint card and the on-screen spacing probe behind the Show all Checkpoints chip. A
 * new Trip plan closes the card and hides ordinary Checkpoints again. The hover tooltip
 * closes when the pointer leaves the map, also from over a dot.
 */
export function CheckpointMapOverlays({ plan }: { plan: PlanResponse }) {
  usePointerLeavesMap(() => useHoveredCheckpoint.getState().setHovered(null));
  useEffect(() => {
    resetCheckpointView(plan.plan_id);
  }, [plan.plan_id]);
  useCheckpointSpacing(plan);
  return <CheckpointCard plan={plan} />;
}
