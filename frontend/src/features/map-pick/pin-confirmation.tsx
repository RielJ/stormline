import { useState } from "react";
import { motion } from "motion/react";
import { Marker } from "react-map-gl/maplibre";

import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { Button } from "@/shared/ui/button";
import { FIRST_PIN, MOVE_PIN, motionTransition, stepOf } from "@/features/map-pick/pick-sequences";
import { SET_AS, usePickStore, useShownPin } from "@/features/map-pick/pick-store";

/**
 * The compact confirmation anchored right under the provisional pin. It follows the pin
 * (glides included), hides while the pin is dragged and fades back in when the drag ends.
 */
export function PinConfirmation({ onConfirm }: { onConfirm: () => void }) {
  const field = usePickStore((s) => s.field);
  const hasPin = usePickStore((s) => s.pin !== null);
  const hidden = usePickStore((s) => s.dragging || s.confirming);
  if (!field || !hasPin || hidden) return null;
  return <Confirmation label={SET_AS[field]} onConfirm={onConfirm} />;
}

function Confirmation({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const shown = useShownPin();
  const reducedMotion = usePrefersReducedMotion();
  // Under the first pin it waits for the drop; after a drag or a glide it fades in at once.
  const [step] = useState(() =>
    usePickStore.getState().lastMove === "drop"
      ? stepOf(FIRST_PIN, "confirmation")
      : stepOf(MOVE_PIN, "confirmation"),
  );
  if (!shown) return null;
  return (
    <Marker longitude={shown[0]} latitude={shown[1]} anchor="top" offset={[0, 6]}>
      <motion.div
        data-testid="pin-confirmation"
        className="floating-card p-1 shadow-md"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={motionTransition(step, reducedMotion)}
        // Clicks here are not map clicks: they must not move the pin.
        onClick={(e) => e.stopPropagation()}
      >
        <Button type="button" size="sm" onClick={onConfirm}>
          {label}
        </Button>
      </motion.div>
    </Marker>
  );
}
