// `node --test` imports this file (playback-store.test.ts): import values only from
// packages or relative siblings with the `.ts` extension.
import { useEffect } from "react";
import { create, type StoreApi } from "zustand";

import { clampHour } from "./playback-hour.ts";

/**
 * Where playback is. `intro` is the camera move into a drive, `playing` advances the
 * Slider hour by itself, `outro` is the camera move back to the overview (ticket 12).
 */
export type PlaybackPhase = "idle" | "intro" | "playing" | "outro";

/** `one`: Drive along a single Route. `all`: Play all Routes at once. */
export type PlaybackMode = "one" | "all";

export type PlaybackState = {
  phase: PlaybackPhase;
  mode: PlaybackMode;
  /** The Route a `one` playback follows; null for `all` and when idle. */
  routeId: string | null;
  /** Hours after the Departure time that the map shows, 0..48, with fractions. */
  hour: number;
};

export type PlaybackActions = {
  /** Set the Slider hour; clamped to 0..48, fractions kept. */
  setHour: (hour: number) => void;
  /** Begin a playback: enters `intro` for the given mode and Route. */
  start: (mode: PlaybackMode, routeId: string | null) => void;
  setPhase: (phase: PlaybackPhase) => void;
  /** End playback: back to `idle`, keeping the hour reached. */
  stop: () => void;
  /** Back to `idle` at hour 0, as for a new Trip plan. */
  reset: () => void;
};

const INITIAL: PlaybackState = { phase: "idle", mode: "all", routeId: null, hour: 0 };

/** The playback store without its React hook: read, act on and subscribe to it. */
export type PlaybackStore = Pick<
  StoreApi<PlaybackState & PlaybackActions>,
  "getState" | "subscribe"
>;

/** A fresh playback store, idle at hour 0. The app has one (`usePlaybackStore`); tests make their own. */
export function createPlaybackStore() {
  return create<PlaybackState & PlaybackActions>()((set) => ({
    ...INITIAL,
    setHour: (hour) => set({ hour: clampHour(hour) }),
    start: (mode, routeId) => set({ phase: "intro", mode, routeId }),
    setPhase: (phase) => set({ phase }),
    stop: () => set({ phase: "idle", routeId: null }),
    reset: () => set(INITIAL),
  }));
}

/**
 * The Slider hour and playback state, shared by the Heatmap slider, the Heatmap layers
 * and (ticket 12) the Truck marker, Drive and Play all. Moving the hour only switches
 * what the map draws; it never fetches (ADR-0009).
 */
export const usePlaybackStore = createPlaybackStore();

/** Back to idle at hour 0 whenever a new Trip plan arrives. */
export function useResetPlaybackOn(planId: string | undefined): void {
  useEffect(() => {
    usePlaybackStore.getState().reset();
  }, [planId]);
}
