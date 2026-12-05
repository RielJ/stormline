import type { Sequence } from "@/shared/motion/sequence";

/**
 * Playback motion (spec: Playback motion) as plain data. Every playback duration lives here
 * and nowhere else. Camera steps have no `reduced` timing, so under reduced motion they jump
 * (duration 0); the Truck card keeps a short fade.
 */

/**
 * Drive Route: the camera flies to the Truck and pitches into the camera view; when it
 * settles, the Truck card grows in from the Truck and playback starts.
 */
export const DRIVE_START: Sequence = [
  { target: "camera", at: 0, duration: 1200, ease: "inOut" },
  { target: "card", at: 1200, duration: 180, ease: "out", reduced: { duration: 150 } },
];

/** Chase and Route view switch; playback also eases back into its view on resume. */
export const VIEW_SWITCH: Sequence = [{ target: "camera", at: 0, duration: 800, ease: "inOut" }];

/** Play all: the camera eases to the north-up overview. */
export const PLAY_ALL_START: Sequence = [{ target: "camera", at: 0, duration: 800, ease: "inOut" }];

/** Exit: the camera returns to the view from before playback started. */
export const EXIT: Sequence = [{ target: "camera", at: 0, duration: 900, ease: "inOut" }];

/** The dock collapses to its control bar and expands again: `transform` only. */
export const DOCK_COLLAPSE: Sequence = [{ target: "dock", at: 0, duration: 300, ease: "drawer" }];

/** The scale the Truck card grows from. */
export const CARD_START_SCALE = 0.96;

/**
 * A camera move ends by itself after its duration plus this, even if MapLibre never reports
 * its end (a move interrupted by another move, or by the user).
 */
export const SETTLE_SLACK_MS = 300;
