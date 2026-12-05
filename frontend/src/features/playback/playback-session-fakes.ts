// Fakes for playback-session.test.ts.
import type { Bounds } from "@/shared/map/bounds";
import type { CameraMotion, CameraTarget, CameraView, MapCamera } from "@/shared/map/map-camera";
import type { CameraPads } from "@/shared/layout/layout-metrics";
import type { KeyPress, KeySource, PlaybackClock } from "./playback-session.ts";

/** Let every pending promise callback run (a real macrotask turn). */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export type FakeClock = PlaybackClock & {
  /**
   * Move time on by `ms`. Timers fire when due and frames run `frameMs` after they were
   * asked for, in time order; promise callbacks run between each.
   */
  advance: (ms: number) => Promise<void>;
  /** Move time to the next timer or frame and run it; false when nothing is pending. */
  step: () => Promise<boolean>;
  /** Frames asked for and not yet run. */
  pendingFrames: () => number;
};

type Pending = { at: number; run: () => void };

/** A clock that only moves when the test calls `advance`. */
export function createFakeClock({ frameMs = 16 }: { frameMs?: number } = {}): FakeClock {
  let time = 1000;
  let lastId = 0;
  const timers = new Map<number, Pending>();
  const frames = new Map<number, Pending>();

  /** The earliest due entry of either queue, timers first on a tie. */
  function nextDue(until: number): [Map<number, Pending>, number, Pending] | null {
    let best: [Map<number, Pending>, number, Pending] | null = null;
    for (const queue of [timers, frames]) {
      for (const [id, entry] of queue) {
        if (entry.at > until) continue;
        if (!best || entry.at < best[2].at || (entry.at === best[2].at && id < best[1])) {
          best = [queue, id, entry];
        }
      }
    }
    return best;
  }

  async function runNext(until: number): Promise<boolean> {
    const due = nextDue(until);
    if (!due) return false;
    const [queue, id, entry] = due;
    queue.delete(id);
    time = entry.at;
    entry.run();
    await flush();
    return true;
  }

  return {
    now: () => time,
    nextFrame(frame) {
      lastId += 1;
      frames.set(lastId, { at: time + frameMs, run: () => frame(time) });
      return lastId;
    },
    cancelFrame: (id) => void frames.delete(id),
    after(ms, fire) {
      lastId += 1;
      timers.set(lastId, { at: time + ms, run: fire });
      return lastId;
    },
    cancel: (id) => void (id !== undefined && timers.delete(id)),
    async advance(ms) {
      const until = time + ms;
      while (await runNext(until));
      time = until;
      await flush();
    },
    step: () => runNext(Infinity),
    pendingFrames: () => frames.size,
  };
}

export type CameraMove = "flyTo" | "easeTo" | "jumpTo" | "fitBounds";

export type CameraCall = {
  move: CameraMove;
  /** The target, or for `fitBounds` its motion. */
  target: CameraTarget;
  /** The box `fitBounds` framed. */
  bounds?: Bounds;
};

export type FakeCamera = MapCamera & {
  /** Every move asked for, in order. */
  calls: CameraCall[];
  /** End the moves still running (only those of `move`, if given) and let callbacks run. */
  finish: (move?: CameraMove) => Promise<void>;
  /** Set what `view()` reports, as if the user had moved the map there. */
  setView: (view: CameraView) => void;
};

const PAD = { top: 1, right: 1, bottom: 1, left: 1 };
export const FAKE_PADS: CameraPads = {
  idle: { ...PAD, top: 10 },
  cine: { ...PAD, top: 20 },
  follow: { ...PAD, top: 30 },
  zero: { top: 0, right: 0, bottom: 0, left: 0 },
};
export const FAKE_OVERVIEW: Bounds = [
  [0, -0.5],
  [1, 0.5],
];
/** Where the fake camera starts: north-up over the overview, framed with the idle pad. */
export const FAKE_VIEW: CameraView = {
  center: [0.5, 0],
  zoom: 5,
  pitch: 0,
  bearing: 0,
  padding: FAKE_PADS.idle,
};

/** A camera that records each move; a move ends only when the test calls `finish`. */
export function createFakeCamera(): FakeCamera {
  const calls: CameraCall[] = [];
  let running: { move: CameraMove; end: () => void }[] = [];
  let current: CameraView = FAKE_VIEW;

  function record(move: CameraMove, target: CameraTarget, bounds?: Bounds): Promise<void> {
    calls.push(bounds ? { move, target, bounds } : { move, target });
    return new Promise((end) => running.push({ move, end }));
  }

  return {
    calls,
    flyTo: (target) => record("flyTo", target),
    easeTo: (target) => record("easeTo", target),
    jumpTo: (target) => record("jumpTo", target),
    fitBounds: (bounds, motion: CameraMotion & { maxZoom?: number } = {}) =>
      record("fitBounds", motion, bounds),
    overview: FAKE_OVERVIEW,
    view: () => current,
    setView: (view) => {
      current = view;
    },
    pads: () => FAKE_PADS,
    async finish(move) {
      const ending = running.filter((m) => !move || m.move === move);
      running = running.filter((m) => !ending.includes(m));
      for (const m of ending) m.end();
      await flush();
    },
  };
}

export type FakeKeys = KeySource & {
  /** Press `key`; reports whether a listener stopped its propagation. */
  press: (key: string) => { stopped: boolean };
  /** How many listeners are attached. */
  listeners: () => number;
};

/** A key source the test presses keys on. */
export function createFakeKeys(): FakeKeys {
  const listeners = new Set<(event: KeyPress) => void>();
  return {
    listen(onKey) {
      const listener = (event: KeyPress) => onKey(event);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    press(key) {
      let stopped = false;
      const event: KeyPress = { key, stopPropagation: () => (stopped = true) };
      for (const listener of listeners) listener(event);
      return { stopped };
    },
    listeners: () => listeners.size,
  };
}
