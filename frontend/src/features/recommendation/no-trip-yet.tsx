import { ChevronRight, Route } from "lucide-react";

import { DEMO_PRESETS, useApplyPreset } from "@/features/trip-form/demo-presets";
import { useUnits } from "@/shared/units/units-store";
import { useTripStore } from "@/features/trip-form/trip-store";
import { RecentTripList } from "@/features/trip-history/recent-trip-list";

/**
 * The Recommendation card before a Trip is submitted. A skeleton here would promise a
 * plan that is not loading, so it says what will appear and lists Recent trips and the
 * Demo presets. A Recent trip only fills the Trip; a Demo preset fills it and plans it.
 */
export function NoTripYet() {
  const applyPreset = useApplyPreset();
  const units = useUnits();
  const needs = useTripStore((s) => missingInput(s));
  return (
    <div className="flex flex-col gap-3" data-testid="no-trip-yet">
      <div className="flex items-center gap-2.5">
        <span className="grid size-[34px] flex-none place-items-center rounded-lg bg-muted text-muted-foreground">
          <Route aria-hidden className="size-[18px]" />
        </span>
        <h2 className="text-[17px] leading-tight font-bold text-balance">No trip yet</h2>
      </div>
      <p className="text-sm text-pretty text-muted-foreground">
        {NEEDS_COPY[needs ?? "plan"]} The Route to take shows here with the reason it won.
      </p>
      <RecentTripList />
      <section aria-labelledby="demo-presets" className="flex flex-col gap-1.5">
        <h3 id="demo-presets" className="text-sm font-medium">
          Demo presets
        </h3>
        <ul className="flex flex-col overflow-hidden rounded-lg border">
          {DEMO_PRESETS.map((preset) => (
            <li key={preset.id} className="not-first:border-t">
              <button
                type="button"
                onClick={() => applyPreset(preset)}
                className="group flex w-full items-center gap-2 py-2 pr-2.5 pl-3 text-left transition-colors duration-150 hover:bg-muted focus-visible:-outline-offset-2"
              >
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-sm leading-tight font-medium text-pretty">
                    {preset.label}
                  </span>
                  <span className="text-xs leading-tight text-muted-foreground tabular-nums">
                    {units.weight(preset.loadLb)}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-3.5 flex-none text-muted-foreground/70 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

type Missing = "places" | "departure" | "load";

const NEEDS_COPY = {
  places: "Pick an origin and a destination, or start from a demo trip.",
  departure: "Set the Departure time to plan this trip.",
  load: "Enter the Load weight to plan this trip.",
  plan: "Press Plan Trip to plan this trip.",
} as const satisfies Record<Missing | "plan", string>;

/** What the Trip still lacks before it can be planned. */
function missingInput(s: {
  origin: unknown;
  destination: unknown;
  departureLocal: string | null;
  loadLb: number | null;
}): Missing | null {
  if (!s.origin || !s.destination) return "places";
  if (s.departureLocal === null) return "departure";
  return s.loadLb === null ? "load" : null;
}
