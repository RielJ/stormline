import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { PlanResponse } from "@/shared/api/types";
import type { CameraView } from "@/shared/map/map-camera";
import { cameraMotion, stepOf } from "@/features/routes/route-map-motion";
import { DRIVE_START, EXIT, PLAY_ALL_START } from "./playback-motion.ts";
import {
  createFakeCamera,
  createFakeClock,
  createFakeKeys,
  FAKE_OVERVIEW,
  FAKE_PADS,
  FAKE_VIEW,
  type CameraCall,
} from "./playback-session-fakes.ts";
import { createPlaybackSession, FOLLOW, type SessionView } from "./playback-session.ts";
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
  forecast: {
    planned_at: "2026-12-03T12:00:00Z",
    providers: ["Fixture"],
    updated_at: "2026-12-03T12:00:00Z",
    stale_at: "2026-12-03T13:00:00Z",
    coverage: 1,
    replay: false,
  },
};
const DRIVE_END = 12.5;
const ALL_END = 20;
/** The test road runs due east, so Chase faces bearing 90. */
const EAST = 90;
/** Longer than any playback camera move and its fallback. */
const LONG_MS = 10_000;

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
  for (let i = 0; i < 2000 && !t.view()?.done; i += 1) await t.clock.step();
  assert.equal(t.view()?.done, true, "reached the end");
}

function assertNear(actual: number, expected: number, message?: string) {
  assert.ok(Math.abs(actual - expected) < 1e-6, message ?? `${actual} ≈ ${expected}`);
}

/** The last follow-camera jump. */
function lastJump(t: Harness) {
  const call = t.camera.calls.findLast((c) => c.move === "jumpTo" && c.target.center);
  assert.ok(call, "a follow jump");
  return call.target;
}

describe("playback session", () => {
  test("Drive: flies into Chase behind the Truck, plays, and stops on the last hour", async () => {
    const t = setup();
    t.session.press("one", driven);

    const { mode, routeId } = t.store.getState();
    assert.deepEqual(
      { phase: t.phase(), mode, routeId, hour: t.hour() },
      { phase: "intro", mode: "one", routeId: "r0", hour: 0 },
    );
    assert.deepEqual(t.view(), { mode: "one", running: true, done: false });
    const fly = cameraMotion(stepOf(DRIVE_START, "camera"), false);
    assert.deepEqual(t.camera.calls, [
      {
        move: "flyTo",
        target: {
          center: truckAt(driven, 0).lngLat,
          zoom: FOLLOW.DRIVE_ZOOM,
          pitch: FOLLOW.DRIVE_PITCH,
          bearing: EAST,
          padding: FAKE_PADS.follow,
          ...fly,
        },
      },
    ]);

    await t.camera.finish("flyTo");
    assert.equal(t.phase(), "playing");
    assert.deepEqual(t.view(), { mode: "one", running: true, done: false });

    // Past the ease from wherever the flight left the camera.
    await t.clock.advance(1000);
    const hour = t.hour();
    assert.ok(hour > 0 && hour < DRIVE_END, `advancing: ${hour}`);
    const jump = lastJump(t);
    assert.deepEqual(jump.center, truckAt(driven, hour).lngLat);
    assert.equal(jump.pitch, FOLLOW.DRIVE_PITCH);
    assert.equal(jump.zoom, FOLLOW.DRIVE_ZOOM);
    assertNear(jump.bearing ?? 0, EAST);

    await playToEnd(t);
    assert.equal(t.hour(), DRIVE_END);
    assert.deepEqual(t.view(), { mode: "one", running: false, done: true });
    assert.equal(t.clock.pendingFrames(), 0);

    // It stays on the last hour with Replay until the user exits.
    await t.clock.advance(LONG_MS);
    assert.equal(t.phase(), "playing");
    assert.deepEqual(t.view(), { mode: "one", running: false, done: true });
    assert.deepEqual(t.phases, ["intro", "playing"]);
  });

  test("Exit returns the camera to the view from before playback, then goes idle", async () => {
    const t = setup();
    await drivePlaying(t);
    await t.clock.advance(300);
    const before = t.camera.calls.length;

    t.session.exit();
    assert.equal(t.phase(), "outro");
    assert.equal(t.view(), null);
    const back = cameraMotion(stepOf(EXIT, "camera"), false);
    assert.deepEqual(t.callsFrom(before), [
      { move: "jumpTo", target: {} },
      {
        move: "easeTo",
        target: {
          center: FAKE_VIEW.center,
          zoom: FAKE_VIEW.zoom,
          pitch: FAKE_VIEW.pitch,
          bearing: FAKE_VIEW.bearing,
          padding: FAKE_VIEW.padding,
          ...back,
        },
      },
    ]);

    await t.camera.finish("easeTo");
    assert.equal(t.phase(), "idle");
    assert.ok(t.hour() > 0, "stopping keeps the hour reached");
    assert.deepEqual(t.phases, ["intro", "playing", "outro", "idle"]);
  });

  test("Exit returns to the view from before the first playback, after a switch of mode", async () => {
    const t = setup();
    const userView: CameraView = { ...FAKE_VIEW, center: [0.2, 0.1], zoom: 7 };
    t.camera.setView(userView);
    await drivePlaying(t);
    t.camera.setView({ ...FAKE_VIEW, zoom: 3 });
    t.session.press("all", driven);
    await t.camera.finish("fitBounds");

    t.session.exit();
    const ease = t.camera.calls.at(-1);
    assert.equal(ease?.move, "easeTo");
    assert.deepEqual(ease?.target.center, userView.center);
    assert.equal(ease?.target.zoom, userView.zoom);
  });

  test("the return finishes even when its camera move never reports its end", async () => {
    const t = setup();
    await drivePlaying(t);
    t.session.exit();
    assert.equal(t.phase(), "outro");
    await t.clock.advance(LONG_MS);
    assert.equal(t.phase(), "idle");
  });

  test("the intro falls back to a timer when the camera move never ends", async () => {
    const t = setup();
    t.session.press("one", driven);
    assert.equal(t.phase(), "intro");
    await t.clock.advance(LONG_MS);
    assert.equal(t.phase(), "playing");
    assert.ok(t.hour() > 0);

    const all = setup();
    all.session.press("all", driven);
    assert.equal(all.phase(), "intro");
    await all.clock.advance(LONG_MS);
    assert.equal(all.phase(), "playing");
  });

  test("a user pan or zoom that stops the flight starts playback from there", async () => {
    const t = setup();
    t.session.press("one", driven);
    const there: CameraView = { ...FAKE_VIEW, center: [0.3, 0.2], zoom: 4 };
    t.camera.setView(there);
    // MapLibre ends an interrupted flight's move: the camera promise resolves.
    await t.camera.finish("flyTo");
    assert.equal(t.phase(), "playing");
    await t.clock.advance(16);
    // The first frame starts from where the user left the camera, easing into Chase.
    const jump = lastJump(t);
    assert.ok(Math.abs((jump.zoom ?? 0) - there.zoom) < 0.1, `from the user's zoom: ${jump.zoom}`);
    await t.clock.advance(1500);
    assert.equal(lastJump(t).zoom, FOLLOW.DRIVE_ZOOM);
  });

  test("Chase and Route view switch while playing and while paused", async () => {
    const t = setup();
    // Slow enough that both switches finish before the Route ends.
    t.store.getState().setSpeed(0.5);
    await drivePlaying(t);
    await t.clock.advance(100);

    t.store.getState().setCameraView("route");
    await t.clock.advance(1200);
    let jump = lastJump(t);
    assert.deepEqual(
      { zoom: jump.zoom, pitch: jump.pitch, bearing: jump.bearing },
      { zoom: FOLLOW.ROUTE_VIEW_ZOOM, pitch: 0, bearing: 0 },
      "Route view: north-up and flat",
    );
    assert.deepEqual(jump.center, truckAt(driven, t.hour()).lngLat);

    t.store.getState().setCameraView("chase");
    await t.clock.advance(1200);
    jump = lastJump(t);
    assert.equal(jump.pitch, FOLLOW.DRIVE_PITCH);
    assert.equal(jump.zoom, FOLLOW.DRIVE_ZOOM);

    // Paused: the switch is one camera move to the view at the current hour.
    t.session.press("one", driven);
    assert.deepEqual(t.view(), { mode: "one", running: false, done: false });
    t.store.getState().setCameraView("route");
    const ease = t.camera.calls.at(-1);
    assert.equal(ease?.move, "easeTo");
    assert.deepEqual(
      { zoom: ease?.target.zoom, pitch: ease?.target.pitch, bearing: ease?.target.bearing },
      { zoom: FOLLOW.ROUTE_VIEW_ZOOM, pitch: 0, bearing: 0 },
    );
    assert.deepEqual(ease?.target.center, truckAt(driven, t.hour()).lngLat);
  });

  test("the camera view chosen before Drive is the one it flies into", async () => {
    const t = setup();
    t.store.getState().setCameraView("route");
    t.session.press("one", driven);
    const fly = t.camera.calls.at(-1);
    assert.equal(fly?.move, "flyTo");
    assert.equal(fly?.target.pitch, 0);
    assert.equal(fly?.target.bearing, 0);
    assert.equal(fly?.target.zoom, FOLLOW.ROUTE_VIEW_ZOOM);
  });

  test("a slider move during the intro cuts it short and pauses", async () => {
    const t = setup();
    t.session.press("one", driven);
    const before = t.camera.calls.length;

    t.store.getState().setHour(5);
    assert.equal(t.phase(), "playing");
    assert.equal(t.hour(), 5);
    assert.deepEqual(t.view(), { mode: "one", running: false, done: false });
    const calls = t.callsFrom(before);
    assert.deepEqual(calls[0], { move: "jumpTo", target: {} });
    assert.deepEqual(calls[1]?.target.center, truckAt(driven, 5).lngLat);

    // Neither the fallback timer nor the intro move ending later starts the frame loop.
    await t.clock.advance(LONG_MS);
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

  test("Pause, Resume, and Replay from hour 0 at the end", async () => {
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
    assert.ok(!t.phases.includes("outro"));
  });

  test("Play all: eases to the north-up overview and runs to the latest arrival", async () => {
    const t = setup();
    await drivePlaying(t);
    await t.clock.advance(200);
    const before = t.camera.calls.length;

    t.session.press("all", driven);
    assert.ok(!t.phases.includes("outro"), "the other mode starts without a return");
    const { mode, routeId } = t.store.getState();
    assert.deepEqual(
      { phase: t.phase(), mode, routeId, hour: t.hour() },
      { phase: "intro", mode: "all", routeId: null, hour: 0 },
    );
    assert.deepEqual(t.view(), { mode: "all", running: true, done: false });
    assert.deepEqual(t.callsFrom(before), [
      { move: "jumpTo", target: { padding: FAKE_PADS.zero } },
      {
        move: "fitBounds",
        bounds: FAKE_OVERVIEW,
        target: {
          padding: FAKE_PADS.cine,
          pitch: 0,
          bearing: 0,
          ...cameraMotion(stepOf(PLAY_ALL_START, "camera"), false),
        },
      },
    ]);

    await t.camera.finish("fitBounds");
    const fitted = t.camera.calls.length;
    await playToEnd(t);
    assert.equal(t.hour(), ALL_END);
    assert.deepEqual(t.callsFrom(fitted), [], "no follow camera in the overview");
  });

  test("Exit during the return finishes it at once", async () => {
    const t = setup();
    await drivePlaying(t);
    t.session.exit();
    assert.equal(t.phase(), "outro");
    assert.equal(t.view(), null);

    t.session.exit();
    assert.equal(t.phase(), "idle");

    // The return's camera move ending later changes nothing.
    await t.camera.finish();
    await t.clock.advance(LONG_MS);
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
    await t.clock.advance(LONG_MS);
    assert.equal(t.hour(), 0);
    assert.equal(t.phase(), "idle");
    assert.deepEqual(t.callsFrom(before), [], "no return");
    assert.ok(!t.phases.includes("outro"));
  });

  test("reduced motion jumps into each camera view instead of flying", async () => {
    const t = setup({ reduced: true });

    t.session.press("one", driven);
    assert.deepEqual(t.camera.calls, [
      {
        move: "jumpTo",
        target: {
          center: truckAt(driven, 0).lngLat,
          zoom: FOLLOW.DRIVE_ZOOM,
          pitch: FOLLOW.DRIVE_PITCH,
          bearing: EAST,
          padding: FAKE_PADS.follow,
        },
      },
    ]);
    await t.camera.finish();
    assert.equal(t.phase(), "playing");
    await t.clock.advance(100);

    // A view switch lands on the next frame, with no easing.
    t.store.getState().setCameraView("route");
    await t.clock.advance(16);
    assert.equal(lastJump(t).pitch, 0);
    assert.equal(lastJump(t).zoom, FOLLOW.ROUTE_VIEW_ZOOM);

    const before = t.camera.calls.length;
    t.session.exit();
    const back = t.callsFrom(before).find((c) => c.move === "easeTo");
    assert.equal(back?.target.duration, 0);
    await t.camera.finish();
    assert.equal(t.phase(), "idle");
  });
});

describe("playback speed and rests", () => {
  // One 100 ms frame per step: 0.1 s of simulated time.
  async function rate(t: Harness, mode: "one" | "all", from: number): Promise<number> {
    t.store.getState().setHour(from);
    t.session.press(mode, driven);
    await t.clock.advance(100);
    t.session.press(mode, driven);
    return (t.hour() - from) / 0.1;
  }

  test("the speed multiplier scales Drive and Play all", async () => {
    const t = setup({ frameMs: 100 });
    await drivePlaying(t);
    const atOne = await rate(t, "one", 0.5);
    t.store.getState().setSpeed(2);
    assertNear(await rate(t, "one", 0.5), atOne * 2);
    t.store.getState().setSpeed(0.5);
    assertNear(await rate(t, "one", 0.5), atOne / 2);

    t.store.getState().setSpeed(1);
    t.session.press("all", driven);
    await t.camera.finish("fitBounds");
    t.session.press("all", driven);
    const allAtOne = await rate(t, "all", 0.5);
    t.store.getState().setSpeed(2);
    assertNear(await rate(t, "all", 0.5), allAtOne * 2);
  });

  test("Drive fast-forwards through Hours of Service rests", async () => {
    const t = setup({ frameMs: 100 });
    await drivePlaying(t);
    const driving = await rate(t, "one", 0.5);
    const atBreak = await rate(t, "one", 1.2);
    const offDuty = await rate(t, "one", 5);
    assert.ok(atBreak > driving * 2, `Break ${atBreak} > driving ${driving}`);
    assertNear(offDuty, atBreak);
    assertNear(await rate(t, "one", 1.7), driving);
  });

  test("Play all fast-forwards only while every Truck on the road is parked", async () => {
    const t = setup({ frameMs: 100 });
    t.session.press("all", driven);
    await t.camera.finish("fitBounds");
    t.session.press("all", driven);
    const driving = await rate(t, "all", 0.5);
    // Both trucks share the road and rests: both are off-duty at hour 5.
    assert.ok((await rate(t, "all", 5)) > driving * 2);
  });
});
