import type { ComponentProps } from "react";

import type { PlanResponse } from "@/shared/api/types";
import { useHeatmapQuery } from "@/features/heatmap/use-heatmap-query";
import type { PlaybackHandle } from "@/features/playback/playback-controls";
import { useViewedRoute } from "@/features/routes/use-route-focus";
import { DockPlaceholder } from "@/features/timeline/dock-placeholder";
import type { HeatmapState } from "@/features/timeline/dock-header";
import { RouteDock } from "@/features/timeline/route-dock";

type DockSlotProps =
  | {
      kind: "planned";
      plan: PlanResponse;
      /** The playback session, shared with the status pill. */
      session: PlaybackHandle;
      phone: boolean;
      /** Phone: the selected lane only (the sheet at its peek) or every lane. */
      phoneLanes?: "selected" | "all";
    }
  | {
      kind: "empty";
      state: ComponentProps<typeof DockPlaceholder>["state"];
      phone: boolean;
    };

/**
 * The dock region of the Planned layout (contract C3): the Day Shift dock for a Trip plan,
 * else its placeholder. The dock's header holds the Heatmap's loading and failure states.
 */
export function DockSlot(props: DockSlotProps) {
  switch (props.kind) {
    case "planned":
      return (
        <PlannedDock
          plan={props.plan}
          session={props.session}
          phone={props.phone}
          phoneLanes={props.phoneLanes}
        />
      );
    case "empty":
      return <DockPlaceholder phone={props.phone} state={props.state} />;
    default: {
      const _exhaustive: never = props;
      return _exhaustive;
    }
  }
}

function PlannedDock({
  plan,
  session,
  phone,
  phoneLanes,
}: {
  plan: PlanResponse;
  session: PlaybackHandle;
  phone: boolean;
  phoneLanes?: "selected" | "all";
}) {
  const viewed = useViewedRoute(plan);
  const heatmapQuery = useHeatmapQuery(plan.plan_id);
  const heatmap: HeatmapState = {
    heatmap: heatmapQuery.data,
    isPending: heatmapQuery.isPending,
    isError: heatmapQuery.isError,
    retrying: heatmapQuery.isFetching,
    onRetry: () => void heatmapQuery.refetch(),
  };
  return (
    <RouteDock
      plan={plan}
      heatmap={heatmap}
      session={session}
      viewed={viewed}
      compact={phone}
      phoneLanes={phoneLanes}
    />
  );
}
