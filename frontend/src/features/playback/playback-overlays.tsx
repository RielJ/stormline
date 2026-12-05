import type { PlanResponse } from "@/shared/api/types";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { StatusPill } from "@/features/playback/status-pill";
import { TruckOverlays } from "@/features/playback/truck-card";
import { KeyNodePins } from "@/features/routes/key-node-pins";
import { useDrivenRouteId } from "@/features/routes/use-route-focus";

/** The key-node pins step this often during Drive, so they do not re-render every frame. */
const PIN_STEP_H = 0.1;

/** Playback's overlays over the map: the status pill while a playback runs. */
export function PlaybackOverlays({ plan, onExit }: { plan: PlanResponse; onExit: () => void }) {
  return <StatusPill plan={plan} onExit={onExit} />;
}

/**
 * Playback's overlays inside `<Map>` (MapShell's `mapOverlays`): the Truck card (or Play
 * all's live tags) and the driven Route's key-node pins.
 */
export function PlaybackMapOverlays({ plan }: { plan: PlanResponse }) {
  return (
    <>
      <TruckOverlays plan={plan} />
      <DrivePins plan={plan} />
    </>
  );
}

/** During Drive, the driven Route's key-node pins, lit as the truck passes them. */
function DrivePins({ plan }: { plan: PlanResponse }) {
  const routeId = useDrivenRouteId();
  const upTo = usePlaybackStore((s) => Math.floor(s.hour / PIN_STEP_H) * PIN_STEP_H);
  const route = plan.routes.find((r) => r.id === routeId);
  return route ? <KeyNodePins route={route} upTo={upTo} /> : null;
}
