import { useCallback } from "react";
import { useStore } from "zustand";

import type { PlanResponse } from "@/shared/api/types";
import { selectCheckpoint } from "@/features/checkpoints/select-checkpoint";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { useRevealStore } from "@/features/reveal/reveal-store";
import { KeyNodePins } from "@/features/routes/key-node-pins";
import { RouteHoverCard } from "@/features/routes/route-hover-card";
import { routeFocusStore, useViewedRoute } from "@/features/routes/use-route-focus";

type RouteMapOverlaysProps = {
  plan: PlanResponse;
  /** What the Route timeline dock takes off the bottom, so the card stays above it. */
  dockHeight: number;
};

/**
 * The key nodes on the map (spec: Map presentation): the selected Route's, as pins that open
 * the anchored Checkpoint card. While another Route is hovered (its line, tab or lane) its
 * pins show instead, for the moment, and let the pointer through. None during a reveal or a
 * playback.
 */
function RouteKeyNodes({ plan }: { plan: PlanResponse }) {
  const viewed = useViewedRoute(plan).route;
  const hoveredId = useStore(routeFocusStore, (s) => s.hovered?.routeId ?? null);
  const idle = usePlaybackStore((s) => s.phase === "idle");
  const settled = useRevealStore((s) => s.frame.settle >= 1);
  const open = useCallback(
    (index: number) => selectCheckpoint({ routeId: viewed.id, index }),
    [viewed.id],
  );
  if (!idle || !settled) return null;
  const hovered = hoveredId === viewed.id ? undefined : plan.routes.find((r) => r.id === hoveredId);
  if (hovered) return <KeyNodePins key={hovered.id} route={hovered} />;
  return <KeyNodePins key={viewed.id} route={viewed} onOpen={open} />;
}

/**
 * The Routes' overlays inside `<Map>` (MapShell's `mapOverlays`): the key-node pins and the
 * hover summary.
 */
export function RouteMapOverlays({ plan, dockHeight }: RouteMapOverlaysProps) {
  return (
    <>
      <RouteKeyNodes plan={plan} />
      <RouteHoverCard plan={plan} dockHeight={dockHeight} />
    </>
  );
}
