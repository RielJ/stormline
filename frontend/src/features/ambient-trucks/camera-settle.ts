// When the camera counts as settled, and how a settled camera refills the view with trips.
// Pure: time is passed in, so tests need no timers.

/** The camera is settled after this long without movement (any movement restarts the wait). */
export const SETTLE_MS = 400;

/** After a settle, empty trip slots refill within this long (instead of one respawn at a time). */
export const REFILL_MS = 1600;

/** Retired trips (offscreen after a move) fade out over this long. */
export const RETIRE_MS = 400;

export type CameraSettle = {
  /** The camera moved (movestart, move, resize, zoom ...) at `now`. */
  moved(now: number): void;
  /** True from the first movement until the camera has been still for `SETTLE_MS`. */
  moving(now: number): boolean;
  /** True exactly once per rest: on the first call after the camera has settled. */
  settled(now: number): boolean;
};

export function createCameraSettle(settleMs = SETTLE_MS): CameraSettle {
  let lastMove = -Infinity;
  let pending = false;
  const moving = (now: number) => pending && now - lastMove < settleMs;
  return {
    moved(now) {
      lastMove = now;
      pending = true;
    },
    moving,
    settled(now) {
      if (!pending || moving(now)) return false;
      pending = false;
      return true;
    },
  };
}
