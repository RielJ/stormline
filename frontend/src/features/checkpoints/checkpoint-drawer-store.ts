import { create } from "zustand";

/** The Checkpoint the drawer shows: a Route and the Checkpoint's index on it. */
export type DrawerTarget = { routeId: string; index: number };

type CheckpointDrawerState = {
  target: DrawerTarget | null;
  /** What had focus when the drawer opened; focus returns there when it closes. */
  returnTo: HTMLElement | null;
  open: (target: DrawerTarget) => void;
  /** Show another Checkpoint of the same Route (↑/↓ and the nearby list). */
  show: (index: number) => void;
  close: () => void;
};

/** The Checkpoint drawer (v6 `openDrawer`): opened from Worst checkpoint or a dot click. */
export const useCheckpointDrawer = create<CheckpointDrawerState>()((set, get) => ({
  target: null,
  returnTo: null,
  open: (target) => {
    const active = document.activeElement;
    // Opening a second Checkpoint keeps the first opener as the place to return to.
    const returnTo = get().target
      ? get().returnTo
      : active instanceof HTMLElement && active !== document.body
        ? active
        : null;
    set({ target, returnTo });
  },
  show: (index) => {
    const target = get().target;
    if (target) set({ target: { ...target, index } });
  },
  close: () => set({ target: null }),
}));
