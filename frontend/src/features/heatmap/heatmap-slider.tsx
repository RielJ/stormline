import { RotateCw } from "lucide-react";

import type { HeatmapResponse } from "@/shared/api/types";
import { Button } from "@/shared/ui/button";
import { Skeleton } from "@/shared/ui/skeleton";
import { Slider } from "@/shared/ui/slider";
import { formatEta } from "@/features/checkpoints/format-eta";
import { MAX_SLIDER_HOUR, wholeHour } from "@/features/playback/playback-hour";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { StressScenarioBadge } from "@/features/stress-scenario/stress-scenario-badge";

type HeatmapSliderProps = {
  heatmap: HeatmapResponse | undefined;
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  /** The origin's IANA zone; the Slider hour's clock time shows in it. */
  timeZone: string;
  /** The Heatmap shows the Stress scenario's replayed storm: label it. */
  stressScenario: boolean;
};

function hoursText(hour: number, clock: string): string {
  const hours = `${hour} hours after departure`;
  return clock ? `${hours}, ${clock}` : hours;
}

const PANEL = "flex w-full flex-col gap-2 rounded-lg border bg-background/95 p-3 shadow-md";

/**
 * The Slider hour control over the map: a skeleton while the Heatmap loads, "Heatmap
 * unavailable" with a retry if it failed (the Routes stay usable), else a 0..48 h slider.
 */
export function HeatmapSlider({
  heatmap,
  isPending,
  isError,
  onRetry,
  timeZone,
  stressScenario,
}: HeatmapSliderProps) {
  // The slider shows and steps whole hours; playback (ticket 12) sets fractional ones.
  const hour = usePlaybackStore((s) => wholeHour(s.hour));
  const setHour = usePlaybackStore((s) => s.setHour);

  if (isError) {
    return (
      <div className={PANEL} role="status">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Heatmap unavailable</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCw data-icon="inline-start" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (isPending || !heatmap) {
    return (
      <div className={PANEL} aria-busy="true" aria-label="Loading Heatmap">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-3 w-full" />
      </div>
    );
  }

  const unix = heatmap.hours[hour];
  const clock =
    unix === undefined ? "" : formatEta({ etaUtc: new Date(unix * 1000).toISOString(), timeZone });

  return (
    <div className={PANEL}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="flex items-center gap-2 font-medium">
          Heatmap +{hour} h{stressScenario ? <StressScenarioBadge /> : null}
        </span>
        <span className="text-muted-foreground tabular-nums">{clock}</span>
      </div>
      <Slider
        thumbLabel="Hours after departure"
        thumbValueText={hoursText(hour, clock)}
        min={0}
        max={MAX_SLIDER_HOUR}
        step={1}
        value={[hour]}
        onValueChange={([next]) => {
          if (next !== undefined) setHour(wholeHour(next));
        }}
      />
    </div>
  );
}
