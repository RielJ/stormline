import { motion } from "motion/react";

import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { MODE_SWITCH, motionTransition, stepOf } from "@/features/trip-editor/describe-sequences";
import { useEditorStore, type EditorMode } from "@/features/trip-editor/editor-store";

const MODES = [
  { mode: "describe", label: "Describe" },
  { mode: "map", label: "Map" },
] as const satisfies readonly { mode: EditorMode; label: string }[];

/**
 * The editor header's **Describe** / **Map** segmented control. Both modes edit the same
 * draft, so switching keeps the prompt, the candidates, the pins and the Trip details.
 */
export function ModeSwitch() {
  const current = useEditorStore((s) => s.mode);
  const setMode = useEditorStore((s) => s.setMode);
  const reduced = usePrefersReducedMotion();
  return (
    <div
      role="group"
      aria-label="Editor mode"
      className="relative inline-flex rounded-lg bg-muted p-0.5 text-sm"
    >
      {MODES.map(({ mode, label }) => {
        const pressed = current === mode;
        return (
          <button
            key={mode}
            type="button"
            aria-pressed={pressed}
            onClick={() => setMode(mode)}
            className={cn(
              "relative rounded-md px-3 py-1 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              pressed ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {pressed ? (
              // The indicator slides from the old mode to the new one.
              <motion.span
                aria-hidden
                layoutId="trip-editor-mode-indicator"
                transition={motionTransition(stepOf(MODE_SWITCH, "indicator"), { reduced })}
                className="absolute inset-0 rounded-md bg-background shadow-sm"
              />
            ) : null}
            <span className="relative">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
