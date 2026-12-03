// Runs under `node --test` (see playback-hour.test.ts for the import convention).
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { usePlaybackStore } from "./playback-store.ts";

const store = usePlaybackStore;

describe("usePlaybackStore", () => {
  beforeEach(() => store.getState().reset());

  test("starts idle at hour 0 with no Route", () => {
    const { phase, mode, routeId, hour } = store.getState();
    assert.deepEqual(
      { phase, mode, routeId, hour },
      {
        phase: "idle",
        mode: "all",
        routeId: null,
        hour: 0,
      },
    );
  });

  test("setHour keeps fractions and clamps to 0..48", () => {
    store.getState().setHour(12.25);
    assert.equal(store.getState().hour, 12.25);
    store.getState().setHour(99);
    assert.equal(store.getState().hour, 48);
  });

  test("start enters the intro for one Route, setPhase moves on, stop returns to idle", () => {
    store.getState().setHour(5.5);
    store.getState().start("one", "B");
    assert.equal(store.getState().phase, "intro");
    assert.equal(store.getState().mode, "one");
    assert.equal(store.getState().routeId, "B");

    store.getState().setPhase("playing");
    assert.equal(store.getState().phase, "playing");

    store.getState().stop();
    assert.equal(store.getState().phase, "idle");
    assert.equal(store.getState().routeId, null);
    assert.equal(store.getState().hour, 5.5, "stopping keeps the hour reached");
  });

  test("start for all Routes has no single Route", () => {
    store.getState().start("all", null);
    assert.equal(store.getState().mode, "all");
    assert.equal(store.getState().routeId, null);
  });

  test("reset (a new Trip plan) returns to idle at hour 0", () => {
    store.getState().start("one", "A");
    store.getState().setHour(30.5);
    store.getState().reset();
    assert.equal(store.getState().phase, "idle");
    assert.equal(store.getState().hour, 0);
    assert.equal(store.getState().routeId, null);
  });
});
