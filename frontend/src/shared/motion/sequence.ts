import { EASES, type EaseName } from "@/shared/motion/easing";

/** When a step runs on the sequence's timeline, in ms from its start, and on which curve. */
export type StepTiming = {
  /** Start, in ms from the start of the sequence. */
  at: number;
  /** Length in ms; 0 jumps to the final state at `at`. */
  duration: number;
  ease: EaseName;
};

/**
 * One thing that moves. `target` is a name the caller maps to what moves (a card, a layer, the
 * veil). Under reduced motion the step runs its `reduced` timing instead (spec: Reduced motion,
 * an opacity cross-fade of 150 to 200 ms, with no stagger, so `at` defaults to 0). A step with
 * no `reduced` timing jumps to its final state at once.
 */
export type SequenceStep = StepTiming & {
  target: string;
  reduced?: { at?: number; duration: number; ease?: EaseName };
};

/** A timed sequence as plain data. Durations live here, in each feature's sequence, only. */
export type Sequence = readonly SequenceStep[];

/** A step's eased progress, 0 at its start state and 1 at its final state. */
export type StepFrame = { index: number; target: string; progress: number };

/** The time source and frame scheduler. Tests inject a fake one. */
export type FrameClock = {
  now: () => number;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (id: number) => void;
};

export const browserClock: FrameClock = {
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
};

export type SequenceController = {
  /**
   * Play forward from the current frame. Resolves when this run stops: at the end, or when
   * `skipToEnd`, `reverse` or `stop` cuts it short.
   */
  play: () => Promise<void>;
  /** Play backward from the current frame to the start. Resolves like `play`. */
  reverse: () => Promise<void>;
  /** Put every step at its final state now (input always wins). */
  skipToEnd: () => void;
  /** Freeze at the current frame. */
  stop: () => void;
  /**
   * Resolves no earlier than `ms` after the last `play` from the start (or after now, before
   * any play). Under reduced motion it resolves at once. The caller awaits it alongside the
   * real network wait, which is never shortened.
   */
  minimum: (ms: number) => Promise<void>;
  /** Every step's progress at the current frame. */
  frame: () => readonly StepFrame[];
};

type Settled = "start" | "end" | null;

function timingOf(step: SequenceStep, reducedMotion: boolean): StepTiming {
  if (!reducedMotion) return step;
  if (!step.reduced) return { at: 0, duration: 0, ease: step.ease };
  return {
    at: step.reduced.at ?? 0,
    duration: step.reduced.duration,
    ease: step.reduced.ease ?? step.ease,
  };
}

function linearProgress(timing: StepTiming, elapsed: number): number {
  if (timing.duration <= 0) return elapsed >= timing.at ? 1 : 0;
  return Math.min(1, Math.max(0, (elapsed - timing.at) / timing.duration));
}

/**
 * Plays `sequence`, calling `onFrame` with every step's eased progress on each frame. Every
 * run can be reversed or finished from its current frame.
 */
export function createSequenceController({
  sequence,
  onFrame,
  reducedMotion,
  clock = browserClock,
}: {
  sequence: Sequence;
  onFrame: (frame: readonly StepFrame[]) => void;
  reducedMotion: boolean;
  clock?: FrameClock;
}): SequenceController {
  const steps = sequence.map((step, index) => ({
    index,
    target: step.target,
    timing: timingOf(step, reducedMotion),
  }));
  const total = Math.max(0, ...steps.map(({ timing }) => timing.at + timing.duration));

  let elapsed = 0;
  // Pinned to the start or end state; a zero-length step is otherwise ambiguous at its `at`.
  let settled: Settled = "start";
  let frameId: number | null = null;
  let finishRun: (() => void) | null = null;
  let playStartedAt: number | null = null;

  function frame(): StepFrame[] {
    return steps.map(({ index, target, timing }) => {
      const linear =
        settled === "start" ? 0 : settled === "end" ? 1 : linearProgress(timing, elapsed);
      return { index, target, progress: EASES[timing.ease].fn(linear) };
    });
  }

  function endRun(): void {
    if (frameId !== null) clock.cancelFrame(frameId);
    frameId = null;
    const finish = finishRun;
    finishRun = null;
    finish?.();
  }

  function settle(at: "start" | "end"): void {
    endRun();
    elapsed = at === "start" ? 0 : total;
    settled = at;
    onFrame(frame());
  }

  function run(direction: 1 | -1): Promise<void> {
    endRun();
    if (direction === 1 && elapsed >= total) {
      settle("end");
      return Promise.resolve();
    }
    if (direction === -1 && elapsed <= 0) {
      settle("start");
      return Promise.resolve();
    }
    settled = null;
    const anchor = { time: clock.now(), elapsed };
    const done = new Promise<void>((resolve) => {
      finishRun = resolve;
    });
    const tick = () => {
      frameId = null;
      elapsed = Math.min(
        total,
        Math.max(0, anchor.elapsed + direction * (clock.now() - anchor.time)),
      );
      if (direction === 1 && elapsed >= total) return settle("end");
      if (direction === -1 && elapsed <= 0) return settle("start");
      onFrame(frame());
      frameId = clock.requestFrame(tick);
    };
    // The first frame is drawn at once, so a run responds from its first visible frame.
    onFrame(frame());
    frameId = clock.requestFrame(tick);
    return done;
  }

  return {
    play: () => {
      if (settled === "start" || playStartedAt === null) playStartedAt = clock.now();
      return run(1);
    },
    reverse: () => run(-1),
    skipToEnd: () => settle("end"),
    stop: endRun,
    minimum: (ms) => {
      if (reducedMotion) return Promise.resolve();
      const remaining = ms - (clock.now() - (playStartedAt ?? clock.now()));
      if (remaining <= 0) return Promise.resolve();
      return new Promise((resolve) => setTimeout(resolve, remaining));
    },
    frame,
  };
}
