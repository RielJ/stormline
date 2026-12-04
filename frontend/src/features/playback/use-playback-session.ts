import { useEffect, useState } from "react";

import type { PlanResponse } from "@/shared/api/types";
import { useMapCamera } from "@/shared/map/map-camera";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { browserPorts } from "@/features/playback/playback-browser";
import { createPlaybackSession, type SessionView } from "@/features/playback/playback-session";

/** Drive and Play all for the controls: the engine, fed the latest camera and plan. */
export function usePlaybackSession(plan: PlanResponse) {
  const camera = useMapCamera();
  const reduced = usePrefersReducedMotion();
  const [view, setView] = useState<SessionView | null>(null);
  const [engine] = useState(() =>
    createPlaybackSession(browserPorts, { camera, reduced, plan }, setView),
  );

  useEffect(() => engine.configure({ camera, reduced, plan }), [engine, camera, reduced, plan]);
  useEffect(() => engine.attach(), [engine]);

  return { view, press: engine.press, exit: engine.exit };
}
