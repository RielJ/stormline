import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { PlanResponse } from "@/shared/api/types";
import { createSequenceController, type FrameClock } from "@/shared/motion/sequence";
import {
  FINAL_FRAME,
  START_FRAME,
  checkpointAppear,
  checkpointRevealOrder,
  drawTimestamps,
  revealFrameOf,
  riskShare,
  routeDrawOrder,
  routeTarget,
} from "./reveal-plan.ts";
import { CHECKPOINT_APPEAR_SPAN, REVEAL } from "./reveal-sequences.ts";

const span = CHECKPOINT_APPEAR_SPAN;

/** A clock that never ticks on its own: frames run only when a test asks. */
function stillClock(): FrameClock {
  return { now: () => 0, requestFrame: () => 1, cancelFrame: () => {} };
}

/**
 * Routes A, B and C. Checkpoints are listed per Route in drive order; their mile marks
 * interleave across Routes so the reveal's order differs from the per-Route listing.
 */
const PLAN = {
  routes: [
    {
      id: "route-a",
      distance_mi: 1000,
      checkpoints: [{ distance_mi: 100 }, { distance_mi: 600 }],
    },
    {
      id: "route-b",
      distance_mi: 500,
      checkpoints: [{ distance_mi: 100 }, { distance_mi: 450 }],
    },
    { id: "route-c", distance_mi: 800, checkpoints: [{ distance_mi: 400 }] },
  ],
} as unknown as PlanResponse;

describe("Route letter order", () => {
  test("Routes draw in the plan's order, which is their letter order", () => {
    assert.deepEqual(routeDrawOrder(PLAN), ["route-a", "route-b", "route-c"]);
  });

  test("each Route's draw starts after the one before it", () => {
    const starts = [0, 1, 2].map((i) => {
      const step = REVEAL.find((s) => s.target === routeTarget(i));
      assert.ok(step, `no draw step for Route ${i}`);
      return step.at;
    });
    assert.deepEqual(
      starts,
      starts.toSorted((a, b) => a - b),
    );
    assert.equal(new Set(starts).size, starts.length);
  });

  test("a draw's timestamps run from 0 at the origin to 1 at the destination", () => {
    const stamps = drawTimestamps([
      [-90, 40],
      [-89, 40],
      [-88, 40],
    ]);
    assert.equal(stamps[0], 0);
    assert.equal(stamps.at(-1), 1);
    assert.ok((stamps[1] ?? 0) > 0.4 && (stamps[1] ?? 0) < 0.6);
  });
});

describe("Checkpoint drive order", () => {
  test("Checkpoints appear by how far along their Route they sit", () => {
    const order = checkpointRevealOrder(PLAN).map((c) => `${c.routeId}#${c.index}`);
    // Shares: A0 0.1, A1 0.6, B0 0.2, B1 0.9, C0 0.5.
    assert.deepEqual(order, ["route-a#0", "route-b#0", "route-c#0", "route-a#1", "route-b#1"]);
  });

  test("a Checkpoint appears once the reveal reaches its share, and not before", () => {
    assert.equal(checkpointAppear({ at: 0, frame: { checkpoints: 0 }, span }), 0);
    assert.equal(checkpointAppear({ at: 0.1, frame: { checkpoints: 0 }, span }), 0);
    assert.ok(checkpointAppear({ at: 0.1, frame: { checkpoints: 0.2 }, span }) > 0);
    assert.equal(checkpointAppear({ at: 0.6, frame: { checkpoints: 0.2 }, span }), 0);
  });

  test("a Checkpoint earlier in drive order is never behind a later one", () => {
    const order = checkpointRevealOrder(PLAN);
    for (const checkpoints of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const shown = order.map((c) => checkpointAppear({ at: c.at, frame: { checkpoints }, span }));
      assert.deepEqual(
        shown,
        shown.toSorted((a, b) => b - a),
      );
    }
  });

  test("before the Risk step every Checkpoint is Unknown; Unknown stays Unknown", () => {
    assert.equal(riskShare("severe", { risk: 0 }), 0);
    assert.equal(riskShare("severe", { risk: 1 }), 1);
    assert.equal(riskShare("unknown", { risk: 1 }), 0);
  });
});

describe("final state after a skip", () => {
  test("skipping the reveal from its first frame lands on the final frame", () => {
    const frames: ReturnType<typeof revealFrameOf>[] = [];
    const controller = createSequenceController({
      sequence: REVEAL,
      reducedMotion: false,
      clock: stillClock(),
      onFrame: (frame) => frames.push(revealFrameOf(frame)),
    });
    void controller.play();
    assert.deepEqual(revealFrameOf(controller.frame()), START_FRAME);
    controller.skipToEnd();
    assert.deepEqual(revealFrameOf(controller.frame()), FINAL_FRAME);
    assert.deepEqual(frames.at(-1), FINAL_FRAME);
  });

  test("the final frame shows every Route, every Checkpoint and its Risk colour", () => {
    assert.ok(FINAL_FRAME.routes.every((share) => share === 1));
    assert.ok(
      checkpointRevealOrder(PLAN).every(
        (c) => checkpointAppear({ at: c.at, frame: FINAL_FRAME, span }) === 1,
      ),
    );
    assert.equal(riskShare("high", FINAL_FRAME), 1);
    assert.equal(riskShare("unknown", FINAL_FRAME), 0);
    assert.equal(FINAL_FRAME.leading, 1);
    assert.equal(FINAL_FRAME.settle, 1);
  });
});
