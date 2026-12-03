import { useEffect } from "react";
import { create } from "zustand";

/** The last Slider hour: 48 hours after the Departure time. */
export const MAX_SLIDER_HOUR = 48;

type SliderHourState = {
  /** Hours after the Departure time that the map shows, 0..48. */
  hour: number;
  /** Set the Slider hour; values outside 0..48 are clamped and rounded to whole hours. */
  setHour: (hour: number) => void;
};

function clampHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  return Math.min(MAX_SLIDER_HOUR, Math.max(0, Math.round(hour)));
}

/**
 * The Slider hour shared by the Heatmap slider and (ticket 12) the Truck marker and
 * autoplay. It switches which precomputed Heatmap hour is drawn; it never fetches.
 */
export const useSliderHour = create<SliderHourState>()((set) => ({
  hour: 0,
  setHour: (hour) => set({ hour: clampHour(hour) }),
}));

/** Back to hour 0 whenever a new Trip plan arrives. */
export function useResetSliderHourOn(planId: string | undefined): void {
  useEffect(() => {
    useSliderHour.getState().setHour(0);
  }, [planId]);
}
