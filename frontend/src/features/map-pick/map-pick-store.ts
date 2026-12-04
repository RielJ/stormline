import { create } from "zustand";

export type PickField = "origin" | "destination";

/**
 * "Choose on map": which Trip field the next map click sets, or null when not picking.
 * While `field` is set the Trip card steps aside and map clicks set a place instead of
 * opening Checkpoints.
 */
type MapPickState = {
  field: PickField | null;
  start: (field: PickField) => void;
  /** Ends picking, whether a place was set or the user cancelled. */
  stop: () => void;
};

export const useMapPickStore = create<MapPickState>()((set) => ({
  field: null,
  start: (field) => set({ field }),
  stop: () => set({ field: null }),
}));
