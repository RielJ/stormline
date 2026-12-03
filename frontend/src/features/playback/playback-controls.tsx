import { Navigation, Pause, Play, type LucideIcon } from "lucide-react";

import type { PlanRoute } from "@/shared/api/types";
import { Button } from "@/shared/ui/button";
import type { PlaybackMode } from "@/features/playback/playback-store";
import type { SessionView } from "@/features/playback/playback-session";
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
 * Drive Route X and Play all, in the dock. Exit lives in the status pill; the >48 h note in
 * the dock head.
 */
export function PlaybackControls({
  session,
  route,
  index,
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
