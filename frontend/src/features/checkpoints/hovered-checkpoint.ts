import { create } from "zustand";

import type { Checkpoint } from "@/shared/api/types";

/** The Checkpoint under the pointer, with what its tooltip needs. */
export type HoveredCheckpoint = {
  checkpoint: Checkpoint;
  routeId: string;
  /** The Route's rank in the plan (0 is Route A). */
  routeIndex: number;
  /** IANA zone of the origin; ETAs show in it. */
  timeZone: string;
  /** Pointer position in pixels, relative to the map container. */
  x: number;
  y: number;
};

type HoveredCheckpointStore = {
  hovered: HoveredCheckpoint | null;
  setHovered: (hovered: HoveredCheckpoint | null) => void;
};

/** Written by the checkpoint layer's onHover, read by `CheckpointTooltip`. */
export const useHoveredCheckpoint = create<HoveredCheckpointStore>()((set) => ({
  hovered: null,
  setHovered: (hovered) => set({ hovered }),
}));
