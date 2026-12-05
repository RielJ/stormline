import { useState } from "react";
import { motion, useIsPresent, type Variants } from "motion/react";
import { ArrowLeft, CircleAlert, Crosshair, Magnet } from "lucide-react";

import { useIsPhone } from "@/shared/layout/use-is-phone";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { useUnitsStore } from "@/shared/units/units-store";
import { accuracyLabel } from "@/features/map-pick/current-location";
import {
  BACK_TO_TRIP,
  CONFIRM_PIN,
  START_PICKING,
  motionTransition,
  stepOf,
} from "@/features/map-pick/pick-sequences";
import {
  SET_AS,
  formatCoordinate,
  useDragPin,
  usePickStore,
  type PickField,
  type SessionEnd,
} from "@/features/map-pick/pick-store";
import { snapDistanceLabel } from "@/features/map-pick/road-snap";

const START = { pill: stepOf(START_PICKING, "pill") };

const TASK: Record<PickField, string> = {
  origin: "Choose origin on map",
  destination: "Choose destination on map",
};

/**
 * The non-modal picking pill: top center on desktop, bottom center above the safe area on
 * a phone. It names the task (announced through a status region), shows the provisional
 * coordinate, offers the snap and the endpoint action, and holds **Back to Trip**.
 */
export function PickingPill({
  field,
  onConfirm,
  onBack,
}: {
  field: PickField;
  onConfirm: () => void;
  onBack: () => void;
}) {
  const phone = useIsPhone();
  const hasPin = usePickStore((s) => s.pin !== null);
  const reducedMotion = usePrefersReducedMotion();
  const present = useIsPresent();
  // Where the editor stands relative to the pill: the dialog is centered on desktop; the
  // phone sheet rises from the same bottom edge as the pill.
  const [from] = useState(() => ({
    y: phone ? 0 : Math.max(0, window.innerHeight / 2 - 80),
    scale: phone ? 1.06 : 1.12,
  }));
  const morph: Variants = {
    editor: { opacity: 0, y: from.y, scale: from.scale },
    pill: { opacity: 1, y: 0, scale: 1, transition: motionTransition(START.pill, reducedMotion) },
    // Back to Trip reverses the start; a confirmed pin grows back into the editor.
    gone: (ended: SessionEnd | null) => ({
      opacity: 0,
      y: from.y,
      scale: from.scale,
      // The confirm sequence has already waited for its 60 percent mark.
      transition: {
        ...motionTransition(
          ended === "confirm" ? stepOf(CONFIRM_PIN, "editor") : stepOf(BACK_TO_TRIP, "pill"),
          reducedMotion,
        ),
        delay: 0,
      },
    }),
  };
  return (
    <motion.div
      data-testid="picking-pill"
      role="group"
      aria-label={TASK[field]}
      // While it morphs back into the editor it takes no clicks and keeps no focus.
      inert={!present}
      variants={morph}
      initial="editor"
      animate="pill"
      exit="gone"
      className={cn(
        "floating-card absolute left-1/2 z-30 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 flex-col gap-2 px-3.5 py-2.5 text-sm",
        phone ? "bottom-[calc(env(safe-area-inset-bottom)+56px)]" : "top-4",
      )}
    >
      <div className="flex items-center gap-3">
        <Crosshair aria-hidden className="size-4 flex-none text-primary" />
        <p role="status" className="mr-auto font-medium">
          {TASK[field]}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft data-icon="inline-start" />
          Back to Trip
        </Button>
      </div>
      <PinDetails />
      {hasPin ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <SnapOffer />
          <Button type="button" size="sm" onClick={onConfirm}>
            {SET_AS[field]}
          </Button>
        </div>
      ) : null}
    </motion.div>
  );
}

/** The provisional coordinate (live while dragging), the fix's accuracy, or why no pin. */
function PinDetails() {
  const pin = usePickStore((s) => s.pin);
  const dragPin = useDragPin((s) => s.position);
  const rejection = usePickStore((s) => s.rejection);
  const source = usePickStore((s) => s.source);
  const system = useUnitsStore((s) => s.system);
  const shown = dragPin ?? pin;
  return (
    <div aria-live="polite" className="flex flex-col gap-1 text-xs">
      {shown ? (
        <p data-testid="pick-coordinate" className="text-muted-foreground tabular-nums">
          {formatCoordinate(shown)}
          {source.kind === "location" ? (
            <span data-testid="pick-accuracy"> · {accuracyLabel(source.accuracyM, system)}</span>
          ) : null}
        </p>
      ) : (
        <p className="text-muted-foreground">Click the map to place a pin. Esc goes back.</p>
      )}
      {rejection ? (
        <p role="alert" className="flex items-center gap-1.5 text-destructive">
          <CircleAlert aria-hidden className="size-3.5 flex-none" />
          {rejection}
        </p>
      ) : null}
    </div>
  );
}

/** **Snap to road** with its distance, when a loaded drivable road is close enough. */
function SnapOffer() {
  const snap = usePickStore((s) => s.snap);
  const dragging = usePickStore((s) => s.dragging);
  const system = useUnitsStore((s) => s.system);
  if (!snap || dragging) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => usePickStore.getState().snapToRoad()}
    >
      <Magnet data-icon="inline-start" />
      Snap to road
      <span className="text-muted-foreground">· {snapDistanceLabel(snap.distanceM, system)}</span>
    </Button>
  );
}
