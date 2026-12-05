import { usePointerLeavesMap } from "@/shared/map/use-pointer-leaves-map";
import { useHoveredRestStop } from "@/features/rest-stops/hovered-rest-stop";

/**
 * The Rest stops' part inside `<Map>` (MapShell's `mapOverlays`): the hover tooltip closes
 * when the pointer leaves the map, also from over a Rest stop pin. Renders nothing.
 */
export function RestStopMapOverlays(): null {
  usePointerLeavesMap(() => useHoveredRestStop.getState().setHovered(null));
  return null;
}
