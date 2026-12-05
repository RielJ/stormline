import { create } from "zustand";

import { cssEase } from "@/shared/motion/easing";
import { DOCK_COLLAPSE } from "@/features/playback/playback-motion";
import { stepOf, timingOf } from "@/features/routes/route-map-motion";

/**
 * Whether the desktop Route timeline is folded to its control bar. The dock owns the choice
 * (its collapse button); the page reads it so the map overlays above the dock follow it.
 * It starts expanded, and the dock resets it when it unmounts.
 */
export const useDockCollapseStore = create<{
  collapsed: boolean;
  toggle: () => void;
  reset: () => void;
}>()((set) => ({
  collapsed: false,
  toggle: () => set((s) => ({ collapsed: !s.collapsed })),
  reset: () => set({ collapsed: false }),
}));

/** The dock's slide (`DOCK_COLLAPSE`) as a CSS `<duration> <easing>`; `0s` when it has none. */
export function dockCollapseTiming(reduced: boolean): string {
  const { duration, ease } = timingOf(stepOf(DOCK_COLLAPSE, "dock"), reduced);
  return duration > 0 ? `${duration}ms ${cssEase(ease)}` : "0s";
}
