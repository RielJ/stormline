import { useMemo } from "react";
import { AnimatePresence, motion } from "motion/react";

import { EASES } from "@/shared/motion/easing";
import { useUnits } from "@/shared/units/units-store";
import { suggestDestinations, type Haul } from "@/features/destination-suggestions/suggest";
import { useEditedTrip } from "@/features/trip-form/trip-store";
import { useSelectPlace } from "@/features/trip-form/use-select-place";

const HAUL_LABEL: Record<Haul, string> = { short: "Short", medium: "Medium", long: "Long" };

/** The list fades in over 150 ms and out over 120 ms (seconds, for `motion/react`). */
const FADE = {
  in: { duration: 0.15, ease: EASES.out.bezier },
  out: { duration: 0.12, ease: EASES.out.bezier },
} as const;

/**
 * Three freight hubs at a short, a medium and a long haul from the origin, shown while the
 * edited Trip has an origin and no destination. Choosing one fills only the destination of
 * the editor draft, with the hub's label and coordinates: no request, and it never plans.
 */
export function DestinationSuggestions({ onChoose }: { onChoose?: () => void }) {
  const origin = useEditedTrip((t) => t.origin);
  const hasDestination = useEditedTrip((t) => t.destination !== null);
  const selectPlace = useSelectPlace();
  const units = useUnits();
  const suggestions = useMemo(() => (origin ? suggestDestinations(origin) : []), [origin]);

  const shown = origin !== null && !hasDestination && suggestions.length > 0;

  return (
    <AnimatePresence initial={false}>
      {shown ? (
        <motion.section
          key="suggestions"
          aria-label="Suggested destinations"
          className="flex flex-col gap-1.5"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: FADE.in }}
          // A leaving list takes no clicks.
          exit={{ opacity: 0, pointerEvents: "none", transition: FADE.out }}
        >
          <p className="text-xs text-muted-foreground">Or try a freight hub:</p>
          <ul className="flex flex-col gap-1">
            {suggestions.map(({ haul, place, approxMi }) => (
              <li key={haul}>
                <button
                  type="button"
                  onClick={() => {
                    selectPlace("destination", place);
                    onChoose?.();
                  }}
                  className="flex w-full items-baseline justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="truncate font-medium">{place.label}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {HAUL_LABEL[haul]} · about {units.distance(approxMi)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
