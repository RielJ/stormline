import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, vi } from "vitest";

import {
  createSequenceController,
  type FrameClock,
  type Sequence,
  type StepFrame,
} from "./sequence.ts";

/**
 * The only test in the project that knows timings (spec: Testing motion). Frames come from a
 * fake injected clock; minimums use Vitest's fake `setTimeout`.
 */

/** The spec's minimums: the waiting card and the Trip plan reveal. */
const WAITING_MIN_MS = 600;
const REVEAL_MIN_MS = 1200;

/** Veil fades in, the Route draws after it, the card enters while the Route finishes. */
const REVEAL: Sequence = [
  { target: "veil", at: 0, duration: 200, ease: "out", reduced: { duration: 150 } },
  { target: "route", at: 200, duration: 400, ease: "inOut" },
  { target: "card", at: 500, duration: 300, ease: "out", reduced: { duration: 150 } },
];
const REVEAL_END_MS = 800;

/** A clock whose time and frames move only when the test advances it. */
function fakeClock() {
  let time = 0;
  let nextId = 1;
  const pending = new Map<number, () => void>();
  const clock: FrameClock = {
    now: () => time,
    requestFrame: (callback) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, callback);
      return id;
    },
    cancelFrame: (id) => {
      pending.delete(id);
    },
  };
  return {
    clock,
    /** Move time on by `ms` and draw one frame. */
    frameAfter(ms: number) {
      time += ms;
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) callback();
    },
    pendingFrames: () => pending.size,
  };
}

function setup({ reducedMotion = false }: { reducedMotion?: boolean } = {}) {
  const fake = fakeClock();
  const frames: (readonly StepFrame[])[] = [];
  const controller = createSequenceController({
    sequence: REVEAL,
    onFrame: (frame) => frames.push(frame),
    reducedMotion,
    clock: fake.clock,
  });
  const progressOf = (target: string, frame = controller.frame()) =>
    frame.find((step) => step.target === target)?.progress;
  return { ...fake, controller, frames, progressOf };
}

/** Tracks whether a promise has settled. */
function settledFlag(promise: Promise<unknown>): () => boolean {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  return () => settled;
}

describe("sequence controller", () => {
  test("plays steps in their timeline order and ends with every step at its final state", async () => {
    const { controller, frameAfter, frames, progressOf } = setup();
    const done = controller.play();
    for (let time = 0; time < REVEAL_END_MS + 100; time += 16) frameAfter(16);
    await done;

    const firstMoved = (target: string) =>
      frames.findIndex((frame) => (progressOf(target, frame) ?? 0) > 0);
    assert.ok(firstMoved("veil") < firstMoved("route"));
    assert.ok(firstMoved("route") < firstMoved("card"));
    assert.deepEqual(
      controller.frame().map((step) => step.progress),
      [1, 1, 1],
    );
  });

  test("skip to end puts every step at its final state and stops drawing frames", async () => {
    const { controller, frameAfter, frames, pendingFrames } = setup();
    const done = controller.play();
    frameAfter(100);
    controller.skipToEnd();
    await done;

    assert.deepEqual(
      frames.at(-1)?.map((step) => step.progress),
      [1, 1, 1],
    );
    assert.equal(pendingFrames(), 0);
  });

  test("reverse from mid-sequence runs back from the current frame to the start", async () => {
    const { controller, frameAfter, frames, progressOf } = setup();
    const forward = controller.play();
    frameAfter(400);
    const midRoute = progressOf("route") ?? 0;
    assert.ok(midRoute > 0 && midRoute < 1);

    const backward = controller.reverse();
    await forward;
    // No jump: the first reversed frame is the frame it reversed from.
    assert.equal(progressOf("route", frames.at(-1)), midRoute);
    frameAfter(100);
    const rewound = progressOf("route") ?? 0;
    assert.ok(rewound > 0 && rewound < midRoute);

    frameAfter(REVEAL_END_MS);
    await backward;
    assert.deepEqual(
      controller.frame().map((step) => step.progress),
      [0, 0, 0],
    );
  });

  test("reduced motion plays the reduced variants together and jumps steps without one", async () => {
    const { controller, frameAfter, progressOf } = setup({ reducedMotion: true });
    const done = controller.play();
    assert.equal(progressOf("route"), 1);
    assert.equal(progressOf("veil"), 0);
    assert.equal(progressOf("card"), 0);

    frameAfter(75);
    const veil = progressOf("veil") ?? 0;
    assert.ok(veil > 0 && veil < 1);
    assert.equal(progressOf("card"), veil);

    frameAfter(75);
    await done;
    assert.deepEqual(
      controller.frame().map((step) => step.progress),
      [1, 1, 1],
    );
  });

  describe("minimum duration", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });
    afterEach(() => vi.useRealTimers());

    for (const minimum of [WAITING_MIN_MS, REVEAL_MIN_MS]) {
      test(`${minimum} ms: a fast network wait is held to the minimum, a slow one is not shortened`, async () => {
        const fast = setup();
        void fast.controller.play();
        const network = new Promise((resolve) => setTimeout(resolve, 100));
        const fastDone = settledFlag(Promise.all([network, fast.controller.minimum(minimum)]));
        await vi.advanceTimersByTimeAsync(minimum - 1);
        assert.equal(fastDone(), false);
        await vi.advanceTimersByTimeAsync(1);
        assert.equal(fastDone(), true);

        const slow = setup();
        void slow.controller.play();
        const slowNetwork = new Promise((resolve) => setTimeout(resolve, minimum + 500));
        const slowDone = settledFlag(Promise.all([slowNetwork, slow.controller.minimum(minimum)]));
        await vi.advanceTimersByTimeAsync(minimum + 499);
        assert.equal(slowDone(), false);
        await vi.advanceTimersByTimeAsync(1);
        assert.equal(slowDone(), true);
      });
    }

    test("the minimum counts from when play started", async () => {
      const { controller, frameAfter } = setup();
      void controller.play();
      frameAfter(REVEAL_MIN_MS - 200);
      const done = settledFlag(controller.minimum(REVEAL_MIN_MS));
      await vi.advanceTimersByTimeAsync(199);
      assert.equal(done(), false);
      await vi.advanceTimersByTimeAsync(1);
      assert.equal(done(), true);
    });

    test("under reduced motion the minimum resolves at once; the network wait stays", async () => {
      const { controller } = setup({ reducedMotion: true });
      void controller.play();
      const minimumDone = settledFlag(controller.minimum(REVEAL_MIN_MS));
      const network = new Promise((resolve) => setTimeout(resolve, 300));
      const allDone = settledFlag(Promise.all([network, controller.minimum(WAITING_MIN_MS)]));
      await vi.advanceTimersByTimeAsync(0);
      assert.equal(minimumDone(), true);
      assert.equal(allDone(), false);
      await vi.advanceTimersByTimeAsync(300);
      assert.equal(allDone(), true);
    });
  });
});
