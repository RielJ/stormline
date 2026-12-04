import type { Layer, PickingInfo } from "@deck.gl/core";
import { ScatterplotLayer } from "@deck.gl/layers";
import { useEffect, useMemo } from "react";

import type { Checkpoint, PlanResponse } from "@/shared/api/types";
import { useCheckpointDrawer } from "@/features/checkpoints/checkpoint-drawer-store";
import { useHoveredCheckpoint } from "@/features/checkpoints/hovered-checkpoint";
import { useMapPickStore } from "@/features/map-pick/map-pick-store";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { riskStyle } from "@/features/risk/risk-style";

type CheckpointDatum = { checkpoint: Checkpoint; routeId: string; index: number };

const OUTLINE: [number, number, number, number] = [255, 255, 255, 230];
const NO_LAYERS: Layer[] = [];

/** One ScatterplotLayer with every Route's Checkpoints, coloured with `riskStyle`. */
export function useCheckpointLayers(plan: PlanResponse | undefined): Layer[] {
  // A new plan moves or removes the hovered Checkpoint; drop its tooltip.
  useEffect(() => {
    useHoveredCheckpoint.getState().setHovered(null);
  }, [plan]);

  return useMemo(() => {
    if (!plan) return NO_LAYERS;
    const { setHovered } = useHoveredCheckpoint.getState();
    const timeZone = plan.timezone;
    // Routes come best first; draw it last so its Checkpoints sit on top.
    const data: CheckpointDatum[] = plan.routes
      .toReversed()
      .flatMap((route) =>
        route.checkpoints.map((checkpoint, index) => ({ checkpoint, routeId: route.id, index })),
      );
    return [
      new ScatterplotLayer<CheckpointDatum>({
        id: "checkpoints",
        data,
        getPosition: (d) => d.checkpoint.position,
        getFillColor: (d) => riskStyle(d.checkpoint).color,
        getLineColor: OUTLINE,
        getRadius: 4,
        radiusUnits: "pixels",
        stroked: true,
        lineWidthUnits: "pixels",
        getLineWidth: 1.5,
        pickable: true,
        autoHighlight: true,
        onHover: ({ object, x, y }: PickingInfo<CheckpointDatum>) => {
          setHovered(object ? { ...object, timeZone, x, y } : null);
        },
        // A click opens the Checkpoint drawer, but not during a playback (v6 checkpointClick)
        // nor while "Choose on map" is picking a place.
        onClick: ({ object }: PickingInfo<CheckpointDatum>) => {
          if (!object || usePlaybackStore.getState().phase !== "idle") return;
          if (useMapPickStore.getState().field) return;
          setHovered(null);
          useCheckpointDrawer.getState().open({ routeId: object.routeId, index: object.index });
        },
      }),
    ];
  }, [plan]);
}
