import { useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import * as format from "@/shared/units/format";
import type { UnitSystem } from "@/shared/units/format";

type UnitsState = {
  system: UnitSystem;
  setSystem: (system: UnitSystem) => void;
};

/**
 * The user's Unit system for everything shown (distance, weight, wind, rain and snow). It
 * is a display preference, not a Trip input: it is kept in localStorage, not the URL, and
 * Reset leaves it alone.
 */
export const useUnitsStore = create<UnitsState>()(
  persist(
    (set) => ({
      system: "us",
      setSystem: (system) => set({ system }),
    }),
    { name: "units", version: 1 },
  ),
);

/** The formatters bound to one Unit system. */
export function unitsFor(system: UnitSystem) {
  return {
    system,
    distance: (mi: number) => format.distance(mi, system),
    distanceNumber: (mi: number) => format.distanceNumber(mi, system),
    distanceUnit: format.distanceUnit(system),
    levelDistance: (mi: number) => format.levelDistance(mi, system),
    withoutForecast: (mi: number) => format.withoutForecast(mi, system),
    milepost: (mi: number) => format.milepost(mi, system),
    weight: (lb: number) => format.weight(lb, system),
    weightUnit: format.weightUnit(system),
    speedNumber: (mph: number) => format.speedNumber(mph, system),
    speedUnit: format.speedUnit(system),
    speed: (mph: number, digits = 0) => format.speed(mph, system, digits),
    precipRate: (inPerHr: number, kind: "rain" | "snow", precise = false) =>
      format.precipRate(inPerHr, system, kind, precise),
    intervalLabel: (mi: number) => format.intervalLabel(mi, system),
  };
}

export type Units = ReturnType<typeof unitsFor>;

/**
 * The formatters bound to the current Unit system. Components re-render only when the
 * system changes, never per playback frame.
 */
export function useUnits(): Units {
  const system = useUnitsStore((s) => s.system);
  return useMemo(() => unitsFor(system), [system]);
}
