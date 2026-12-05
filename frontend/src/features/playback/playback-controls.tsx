import { Navigation, Pause, Play, type LucideIcon } from "lucide-react";
import type { KeyboardEvent } from "react";

import type { PlanRoute } from "@/shared/api/types";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import {
  usePlaybackStore,
  type CameraView,
  type PlaybackMode,
} from "@/features/playback/playback-store";
import type { SessionView } from "@/features/playback/playback-session";
import {
  PLAYBACK_SPEEDS,
  speedLabel,
  type PlaybackSpeed,
} from "@/features/playback/playback-speed";
import { routeLabel } from "@/features/routes/route-format";

/** Drive and Play all from one `usePlaybackSession`: the dock and the status pill share it. */
export type PlaybackHandle = {
  view: SessionView | null;
  press: (mode: PlaybackMode, route: PlanRoute) => void;
  exit: () => void;
};

type PlaybackControlsProps = {
  session: PlaybackHandle;
  /** The Route Drive plays: the selected one, else the Recommended route. */
  route: PlanRoute;
  /** Its rank, for "Route B". */
  index: number;
  /**
   * Playback can't start yet: the first Heatmap frame does not exist (spec: Map reveal). The
   * buttons stay in place and are announced as unavailable.
   */
  disabled?: boolean;
  /** Phone dock: icon-sized labels. */
  compact?: boolean;
};

type ButtonFace = { icon: LucideIcon; label: string };

/** Pause while its session runs, Replay once it finished, Resume while paused (v6 `syncPlay`). */
function faceOf(
  mode: PlaybackMode,
  view: SessionView | null,
  idle: ButtonFace,
): ButtonFace & { pressed: boolean } {
  if (view?.mode !== mode) return { ...idle, pressed: false };
  if (view.running) return { icon: Pause, label: "Pause", pressed: true };
  return { icon: Play, label: view.done ? "Replay" : "Resume", pressed: true };
}

/**
 * Drive Route X and Play all, in the dock header (v6 `syncPlay`). Each turns into Pause while
 * its playback runs, Resume while paused and Replay at the end. Exit lives in the status pill.
 */
export function PlaybackControls({
  session,
  route,
  index,
  disabled = false,
  compact = false,
}: PlaybackControlsProps) {
  const { view, press } = session;
  const drive = faceOf("one", view, { icon: Navigation, label: `Drive ${routeLabel(index)}` });
  const all = faceOf("all", view, { icon: Play, label: "Play all" });

  return (
    <div role="group" aria-label="Playback" className="flex flex-none items-center gap-1.5">
      <Button
        size={compact ? "sm" : "default"}
        aria-pressed={drive.pressed}
        disabled={disabled}
        data-mode="one"
        className={compact ? undefined : "min-w-[146px] font-semibold"}
        onClick={() => press("one", route)}
      >
        <drive.icon data-icon="inline-start" />
        {drive.label}
      </Button>
      <Button
        size={compact ? "sm" : "default"}
        variant="outline"
        aria-pressed={all.pressed}
        disabled={disabled}
        data-mode="all"
        className={
          compact
            ? "aria-pressed:border-primary aria-pressed:text-primary"
            : "min-w-[96px] font-semibold aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
        }
        onClick={() => press("all", route)}
      >
        <all.icon data-icon="inline-start" />
        {all.label}
      </Button>
    </div>
  );
}

type Option<T> = { value: T; label: string; spoken?: string };

type SegmentedProps<T extends string | number> = {
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  compact?: boolean;
};

const ARROWS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as const;

function isArrow(key: string): key is keyof typeof ARROWS {
  return key in ARROWS;
}

/** A small radio group of buttons, with arrow keys as in a native radio group. */
function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  compact = false,
}: SegmentedProps<T>) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!isArrow(e.key)) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.value === value);
    const next = options[(at + ARROWS[e.key] + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    e.currentTarget
      .querySelector<HTMLElement>(`[data-value="${String(next.value)}"]`)
      ?.focus({ preventScroll: true });
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className="inline-flex flex-none items-center gap-0.5 rounded-[10px] bg-muted p-0.5"
      onKeyDown={onKeyDown}
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.spoken}
            data-value={String(option.value)}
            disabled={disabled}
            tabIndex={checked ? 0 : -1}
            className={cn(
              "h-7 rounded-lg px-2 text-xs font-semibold whitespace-nowrap text-muted-foreground tabular-nums transition-[background-color,color] duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-checked:bg-card aria-checked:text-foreground aria-checked:shadow-sm",
              compact && "h-6 px-1.5",
            )}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

const SPEED_OPTIONS = PLAYBACK_SPEEDS.map((speed) => ({
  value: speed,
  label: speedLabel(speed),
})) satisfies Option<PlaybackSpeed>[];

/** 0.5×, 1× and 2× for both playback modes; it can change while a playback runs. */
export function SpeedControl({ compact = false }: { compact?: boolean }) {
  const speed = usePlaybackStore((s) => s.speed);
  const setSpeed = usePlaybackStore((s) => s.setSpeed);
  return (
    <Segmented
      label="Playback speed"
      options={SPEED_OPTIONS}
      value={speed}
      onChange={setSpeed}
      compact={compact}
    />
  );
}

const VIEW_OPTIONS = [
  { value: "chase", label: "Chase" },
  { value: "route", label: "Route view" },
] as const satisfies readonly Option<CameraView>[];

/**
 * Drive Route's camera: Chase (the default) or Route view. Play all keeps its north-up
 * overview, so the choice is unavailable while it runs.
 */
export function CameraViewControl({ compact = false }: { compact?: boolean }) {
  const view = usePlaybackStore((s) => s.cameraView);
  const setView = usePlaybackStore((s) => s.setCameraView);
  const playingAll = usePlaybackStore((s) => s.phase !== "idle" && s.mode === "all");
  return (
    <Segmented
      label="Camera view"
      options={VIEW_OPTIONS}
      value={view}
      onChange={setView}
      disabled={playingAll}
      compact={compact}
    />
  );
}
