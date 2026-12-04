// Runs under `node --test` (see playback-hour.test.ts for the import convention).
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PlanResponse } from "@/shared/api/types";
import {
  createFakeCamera,
  createFakeClock,
  createFakeKeys,
  FAKE_OVERVIEW,
  FAKE_PADS,
  type CameraCall,
} from "./playback-session-fakes.ts";
import { createPlaybackSession, type SessionView } from "./playback-session.ts";
import { createPlaybackStore, type PlaybackPhase } from "./playback-store.ts";
import { truckAt } from "./truck-at.ts";
import { testRoute } from "./test-route.ts";

/** Route r0 arrives at hour 12.5 (see test-route.ts); r1 is the same road, slower, at 20. */
const driven = testRoute();
const plan: PlanResponse = {
  plan_id: "p",
  timezone: "UTC",
  notice: null,
  routes: [driven, { ...testRoute(), id: "r1", total_time_s: 20 * 3600 }],
  recommendation: { route_id: "r0", deciding_tier: null, why: [], all_no_travel: false },
};
const DRIVE_END = 12.5;
const ALL_END = 20;

/** A session on fakes, attached, with everything the test needs to drive and watch it. */
function setup({ reduced = false, frameMs = 16 }: { reduced?: boolean; frameMs?: number } = {}) {
  const store = createPlaybackStore();
  const clock = createFakeClock({ frameMs });
  const keys = createFakeKeys();
  const camera = createFakeCamera();
  const views: (SessionView | null)[] = [];
  const phases: PlaybackPhase[] = [];
  store.subscribe((state, prev) => {
    if (state.phase !== prev.phase) phases.push(state.phase);
  });
  const session = createPlaybackSession({ store, clock, keys }, { camera, reduced, plan }, (view) =>
    views.push(view),
  );
  const detach = session.attach();
  /** Camera calls from index `from` on. */
  const callsFrom = (from: number): CameraCall[] => camera.calls.slice(from);
  return {
    store,
    clock,
    keys,
    camera,
    session,
    phases,
    detach,
    callsFrom,
    view: () => views.at(-1),
    hour: () => store.getState().hour,
    phase: () => store.getState().phase,
  };
}

type Harness = ReturnType<typeof setup>;

/** Press Drive and let its intro move end: playing from hour 0. */
async function drivePlaying(t: Harness) {
  t.session.press("one", driven);
  await t.camera.finish("flyTo");
  assert.equal(t.phase(), "playing");
}

/** Run frames until the playback stops on its last hour, and not a moment longer. */
async function playToEnd(t: Harness) {
  for (let i = 0; i < 1000 && !t.view()?.done; i += 1) await t.clock.step();
  assert.equal(t.view()?.done, true, "reached the end");
}

function assertNear(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);
}

describe("playback session", () => {
  test("Drive: intro, play, reach the end, linger, outro, idle", async () => {
    const t = setup();
    t.session.press("one", driven);

    const { mode, routeId } = t.store.getState();
    assert.deepEqual(
      { phase: t.phase(), mode, routeId, hour: t.hour() },
      {
        phase: "intro",
        mode: "one",
        routeId: "r0",
        hour: 0,
      },
    );
    assert.deepEqual(t.view(), { mode: "one", running: true, done: false });
    assert.deepEqual(t.camera.calls, [
      {
        move: "flyTo",
        target: {
          center: truckAt(driven, 0).lngLat,
          zoom: 6.9,
          pitch: 50,
          bearing: 0,
          padding: FAKE_PADS.follow,
          duration: 2600,
        },
      },
    ]);

    await t.camera.finish("flyTo");
    assert.equal(t.phase(), "playing");
    assert.deepEqual(t.view(), { mode: "one", running: true, done: false });

    await t.clock.advance(300);
    const hour = t.hour();
    assert.ok(hour > 0 && hour < DRIVE_END, `advancing: ${hour}`);
    assert.deepEqual(t.camera.calls.at(-1), {
      move: "jumpTo",
      target: { center: truckAt(driven, hour).lngLat },
    });

    await playToEnd(t);
    assert.equal(t.hour(), DRIVE_END);
    assert.deepEqual(t.view(), { mode: "one", running: false, done: true });
    assert.equal(t.clock.pendingFrames(), 0);

    const atEnd = t.camera.calls.length;
    await t.clock.advance(1399);
    assert.equal(t.phase(), "playing", "lingers on the last frame");
    assert.equal(t.view()?.done, true);

    await t.clock.advance(1);
    assert.equal(t.phase(), "outro");
    assert.equal(t.view(), null);
    assert.deepEqual(t.callsFrom(atEnd), [
      { move: "jumpTo", target: {} },
      {
        move: "easeTo",
        target: { pitch: 0, bearing: 0, padding: FAKE_PADS.zero, duration: 500 },
      },
    ]);

    await t.camera.finish("easeTo");
    assert.deepEqual(t.callsFrom(atEnd + 2), [
      {
        move: "fitBounds",
        bounds: FAKE_OVERVIEW,
        target: { padding: FAKE_PADS.idle, pitch: 0, bearing: 0, duration: 1200 },
      },
    ]);
    assert.equal(t.phase(), "outro");

    await t.camera.finish("fitBounds");
    assert.equal(t.phase(), "idle");
    assert.equal(t.hour(), DRIVE_END, "stopping keeps the hour reached");
    assert.deepEqual(t.phases, ["intro", "playing", "outro", "idle"]);
  });

  test("the outro finishes even when its camera moves never report their end", async () => {
    const t = setup();
    await drivePlaying(t);
    t.session.exit();
    assert.equal(t.phase(), "outro");
    await t.clock.advance(800);
    assert.equal(t.phase(), "outro", "levelling settles after 800 ms, then the fit starts");
    assert.equal(t.camera.calls.at(-1)?.move, "fitBounds");
    await t.clock.advance(1500);
    assert.equal(t.phase(), "idle");
  });

  test("the intro falls back to a timer when the camera move never ends", async () => {
    const t = setup();
    t.session.press("one", driven);
    await t.clock.advance(3399);
    assert.equal(t.phase(), "intro");
    assert.equal(t.hour(), 0);
    await t.clock.advance(1);
    assert.equal(t.phase(), "playing");
    assert.deepEqual(t.view(), { mode: "one", running: true, done: false });

    const all = setup();
    all.session.press("all", driven);
    await all.clock.advance(1399);
    assert.equal(all.phase(), "intro");
    await all.clock.advance(1);
    assert.equal(all.phase(), "playing");
  });

  test("a slider move during the intro cuts it short and pauses", async () => {
    const t = setup();
    t.session.press("one", driven);
    const before = t.camera.calls.length;

    t.store.getState().setHour(5);
    assert.equal(t.phase(), "playing");
    assert.equal(t.hour(), 5);
    assert.deepEqual(t.view(), { mode: "one", running: false, done: false });
    assert.deepEqual(t.callsFrom(before), [
      { move: "jumpTo", target: {} },
      { move: "jumpTo", target: { center: truckAt(driven, 5).lngLat } },
    ]);

    // Neither the fallback timer nor the intro move ending later starts the frame loop.
    await t.clock.advance(5000);
    await t.camera.finish();
    assert.equal(t.hour(), 5);
    assert.equal(t.clock.pendingFrames(), 0);
    assert.deepEqual(t.view(), { mode: "one", running: false, done: false });
  });

  test("a slider move while playing pauses and keeps the session", async () => {
    const t = setup();
    await drivePlaying(t);
    await t.clock.advance(200);

    t.store.getState().setHour(3);
    assert.equal(t.phase(), "playing");
    assert.equal(t.hour(), 3);
    assert.deepEqual(t.view(), { mode: "one", running: false, done: false });
    assert.equal(t.clock.pendingFrames(), 0);
    await t.clock.advance(3000);
    assert.equal(t.hour(), 3);
    assert.equal(t.phase(), "playing");

    // Past the end it stops on the last hour.
    t.store.getState().setHour(40);
    assert.equal(t.hour(), DRIVE_END);
    assert.deepEqual(t.view(), { mode: "one", running: false, done: true });

    // Resuming does not replay the intro.
    t.store.getState().setHour(3);
    const flights = t.camera.calls.filter((c) => c.move === "flyTo").length;
    t.session.press("one", driven);
    assert.deepEqual(t.view(), { mode: "one", running: true, done: false });
    await t.clock.advance(100);
    assert.ok(t.hour() > 3);
    assert.equal(t.camera.calls.filter((c) => c.move === "flyTo").length, flights);
  });

  test("pressing the same mode pauses and resumes, and at the end replays from hour 0", async () => {
    const t = setup();
    t.session.press("one", driven);
    t.session.press("one", driven);
    assert.equal(t.phase(), "intro", "a press during the intro does nothing");

    await t.camera.finish("flyTo");
    await t.clock.advance(200);
    t.session.press("one", driven);
    const paused = t.hour();
    assert.deepEqual(t.view(), { mode: "one", running: false, done: false });
    assert.equal(t.clock.pendingFrames(), 0);
    await t.clock.advance(500);
    assert.equal(t.hour(), paused);

    t.session.press("one", driven);
    assert.deepEqual(t.view(), { mode: "one", running: true, done: false });
    await t.clock.advance(100);
    assert.ok(t.hour() > paused);

    await playToEnd(t);
    t.session.press("one", driven);
    assert.equal(t.phase(), "playing");
    assert.ok(t.hour() < 0.1, `replays from hour 0: ${t.hour()}`);
    assert.deepEqual(t.view(), { mode: "one", running: true, done: false });

    // The replay cancelled the linger: no outro 1400 ms later.
    await t.clock.advance(1400);
    assert.equal(t.phase(), "playing");
    assert.ok(!t.phases.includes("outro"));
  });

  test("pressing the other mode ends the session without a return and starts the new one", async () => {
    const t = setup();
    await drivePlaying(t);
    await t.clock.advance(200);
    const before = t.camera.calls.length;

    t.session.press("all", driven);
    assert.ok(!t.phases.includes("outro"));
    const { mode, routeId } = t.store.getState();
    assert.deepEqual(
      { phase: t.phase(), mode, routeId, hour: t.hour() },
      {
        phase: "intro",
        mode: "all",
        routeId: null,
        hour: 0,
      },
    );
    assert.deepEqual(t.view(), { mode: "all", running: true, done: false });
    assert.deepEqual(t.callsFrom(before), [
      { move: "jumpTo", target: { padding: FAKE_PADS.zero } },
      {
        move: "fitBounds",
        bounds: FAKE_OVERVIEW,
        target: { padding: FAKE_PADS.cine, pitch: 0, bearing: 0, duration: 900 },
      },
    ]);

    // Play all runs to the latest arrival of every Route.
    await t.camera.finish("fitBounds");
    await playToEnd(t);
    assert.equal(t.hour(), ALL_END);
  });

  test("Exit during the outro finishes it at once", async () => {
    const t = setup();
    await drivePlaying(t);
    t.session.exit();
    assert.equal(t.phase(), "outro");
    assert.equal(t.view(), null);

    t.session.exit();
    assert.equal(t.phase(), "idle");

    // The outro's camera moves ending later change nothing.
    await t.camera.finish();
    await t.clock.advance(5000);
    assert.equal(t.phase(), "idle");
    assert.deepEqual(t.phases, ["intro", "playing", "outro", "idle"]);
  });

  test("Esc ends the session and stops the key there", async () => {
    const t = setup();
    assert.equal(t.keys.press("Escape").stopped, false, "no session: Esc is left alone");

    await drivePlaying(t);
    assert.equal(t.keys.press("Enter").stopped, false);
    assert.equal(t.phase(), "playing");

    assert.equal(t.keys.press("Escape").stopped, true);
    assert.equal(t.phase(), "outro");
    assert.equal(t.view(), null);

    t.detach();
    assert.equal(t.keys.listeners(), 0);
  });

  test("a store reset (a new Trip plan) drops the session", async () => {
    const t = setup();
    await drivePlaying(t);
    await t.clock.advance(200);

    t.store.getState().reset();
    assert.equal(t.view(), null);
    assert.equal(t.phase(), "idle");
    assert.equal(t.hour(), 0);
    assert.equal(t.clock.pendingFrames(), 0);

    const before = t.camera.calls.length;
    await t.clock.advance(5000);
    assert.equal(t.hour(), 0);
    assert.equal(t.phase(), "idle");
    assert.deepEqual(t.callsFrom(before), [], "no outro");
    assert.ok(!t.phases.includes("outro"));
  });

  test("reduced motion skips the camera flights", async () => {
    const t = setup();
    t.session.configure({ camera: t.camera, reduced: true, plan });

    t.session.press("one", driven);
    assert.deepEqual(t.camera.calls, [
      { move: "jumpTo", target: { padding: FAKE_PADS.zero } },
      {
        move: "fitBounds",
        bounds: FAKE_OVERVIEW,
        target: { padding: FAKE_PADS.cine, pitch: 0, bearing: 0, duration: 0 },
      },
    ]);

    await t.camera.finish();
    assert.equal(t.phase(), "playing");
    await t.clock.advance(500);
    assert.ok(t.hour() > 0);
    assert.equal(t.camera.calls.length, 2, "no follow camera");

    t.session.exit();
    assert.deepEqual(t.callsFrom(2), [
      { move: "jumpTo", target: {} },
      {
        move: "fitBounds",
        bounds: FAKE_OVERVIEW,
        target: { padding: FAKE_PADS.idle, pitch: 0, bearing: 0, duration: 0 },
      },
    ]);
    await t.camera.finish();
    assert.equal(t.phase(), "idle");
  });

  test("Drive runs faster while the truck is parked at a Rest stop", async () => {
    // One 100 ms frame per step: 0.1 s of simulated hours.
    const t = setup({ frameMs: 100 });
    await drivePlaying(t);

    /** Pause at `from`, resume, run one frame: the hours it advanced. */
    async function step(from: number) {
      t.store.getState().setHour(from);
      t.session.press("one", driven);
      await t.clock.advance(100);
      t.session.press("one", driven);
      return t.hour() - from;
    }

    assertNear(await step(0.5), 0.22); // driving: 2.2 h/s
    assertNear(await step(1.2), 0.9); // Break: 9 h/s
    assertNear(await step(5), 0.9); // Off-duty: 9 h/s
    assertNear(await step(1.7), 0.22);

    // Play all keeps one speed: 3 h/s.
    t.session.press("all", driven);
    await t.camera.finish("fitBounds");
    t.session.press("all", driven);
    t.store.getState().setHour(1.2);
    t.session.press("all", driven);
    await t.clock.advance(100);
    assertNear(t.hour() - 1.2, 0.3);
  });
});
