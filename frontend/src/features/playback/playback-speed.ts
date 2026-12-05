// Pure: how fast a playback moves the Slider hour.
import type { PlaybackMode } from "./playback-store.ts";
import type { TruckState } from "./truck-at.ts";

/** The speeds the dock offers, slowest first. */
export const PLAYBACK_SPEEDS = [0.5, 1, 2] as const;

/** A speed multiplier: 0.5×, 1× or 2×. */
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export const DEFAULT_SPEED: PlaybackSpeed = 1;

/** Simulated hours per second at 1×: Drive Route, and Play all. */
export const BASE_RATE = { one: 2.2, all: 3 } as const satisfies Record<PlaybackMode, number>;

/** Simulated hours per second at 1× while the playback fast-forwards through a rest. */
export const REST_RATE = 9;

/** "0.5×", "1×", "2×". */
export function speedLabel(speed: PlaybackSpeed): string {
  return `${speed}×`;
}

/** A guard for values read back from the DOM, such as a radio's value. */
export function isPlaybackSpeed(value: unknown): value is PlaybackSpeed {
  return PLAYBACK_SPEEDS.some((speed) => speed === value);
}

/**
 * Whether the playback is in an Hours of Service rest it fast-forwards through: every Truck
 * still on the road is parked at a Break or off-duty, and at least one is. A Truck that has
 * arrived does not hold the others back; one still driving keeps normal speed.
 */
export function resting(trucks: readonly TruckState["kind"][]): boolean {
  let parked = false;
  for (const kind of trucks) {
    if (kind === "driving") return false;
    if (kind === "break" || kind === "off_duty") parked = true;
  }
  return parked;
}

/**
 * Simulated hours per second: the mode's base rate, or the rest rate while every Truck on
 * the road is parked (`resting`), times the speed multiplier.
 */
export function playbackRate({
  mode,
  trucks,
  speed,
}: {
  mode: PlaybackMode;
  /** What each played Truck is doing at the current hour: one for Drive, all for Play all. */
  trucks: readonly TruckState["kind"][];
  speed: PlaybackSpeed;
}): number {
  const rate = resting(trucks) ? REST_RATE : BASE_RATE[mode];
  return rate * speed;
}
