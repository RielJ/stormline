import type { KeySource, PlaybackClock, SessionPorts } from "@/features/playback/playback-session";
import { usePlaybackStore } from "@/features/playback/playback-store";

/** The browser's clock: animation frames, `performance.now` and window timers. */
export const browserClock: PlaybackClock = {
  now: () => performance.now(),
  nextFrame: (frame) => requestAnimationFrame(frame),
  cancelFrame: (id) => cancelAnimationFrame(id),
  after: (ms, fire) => window.setTimeout(fire, ms),
  cancel: (id) => window.clearTimeout(id),
};

/** Window keydown in the capture phase, so the session sees a key before the page does. */
export const windowKeys: KeySource = {
  listen(onKey) {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener, { capture: true });
    return () => window.removeEventListener("keydown", listener, { capture: true });
  },
};

/** The app's playback session ports: the shared playback store, the browser clock and keys. */
export const browserPorts: SessionPorts = {
  store: usePlaybackStore,
  clock: browserClock,
  keys: windowKeys,
};
