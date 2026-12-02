import { create } from "zustand";

import type { RestStop } from "@/shared/api/types";

/** The Rest stop pin under the pointer, with what its tooltip needs. */
export type HoveredRestStop = {
  restStop: RestStop;
  /** "Route A", by rank. */
  routeLabel: string;
  /** IANA zone of the origin; times show in it. */
  timeZone: string;
  /** Pointer position in pixels, relative to the map container. */
  x: number;
  y: number;
};

type HoveredRestStopStore = {
  hovered: HoveredRestStop | null;
  setHovered: (hovered: HoveredRestStop | null) => void;
};

/** Written by the Rest stop layer's onHover, read by `RestStopTooltip`. */
export const useHoveredRestStop = create<HoveredRestStopStore>()((set) => ({
  hovered: null,
  setHovered: (hovered) => set({ hovered }),
}));
