import assert from "node:assert/strict";
import { describe, test } from "vitest";

import {
  BASE_RATE,
  isPlaybackSpeed,
  playbackRate,
  REST_RATE,
  resting,
  speedLabel,
} from "./playback-speed.ts";

describe("playback speed", () => {
  test("the multiplier scales the base rate", () => {
    assert.equal(playbackRate({ mode: "one", trucks: ["driving"], speed: 1 }), BASE_RATE.one);
    assert.equal(playbackRate({ mode: "one", trucks: ["driving"], speed: 2 }), BASE_RATE.one * 2);
    assert.equal(
      playbackRate({ mode: "all", trucks: ["driving", "driving"], speed: 0.5 }),
      BASE_RATE.all / 2,
    );
  });

  test("Drive fast-forwards through a Break and an off-duty period, at any speed", () => {
    assert.equal(playbackRate({ mode: "one", trucks: ["break"], speed: 1 }), REST_RATE);
    assert.equal(playbackRate({ mode: "one", trucks: ["off_duty"], speed: 2 }), REST_RATE * 2);
    assert.equal(playbackRate({ mode: "one", trucks: ["off_duty"], speed: 0.5 }), REST_RATE / 2);
  });

  test("Play all fast-forwards only while no Truck is driving", () => {
    assert.equal(resting(["off_duty", "break"]), true);
    assert.equal(resting(["off_duty", "arrived"]), true, "an arrived Truck does not hold it back");
    assert.equal(resting(["off_duty", "driving"]), false);
    assert.equal(resting(["arrived", "arrived"]), false, "nothing left to fast-forward");
    assert.equal(resting([]), false);
    assert.equal(
      playbackRate({ mode: "all", trucks: ["break", "driving"], speed: 1 }),
      BASE_RATE.all,
    );
  });

  test("labels and the guard", () => {
    assert.equal(speedLabel(0.5), "0.5×");
    assert.equal(speedLabel(2), "2×");
    assert.equal(isPlaybackSpeed(1), true);
    assert.equal(isPlaybackSpeed(3), false);
    assert.equal(isPlaybackSpeed("1"), false);
  });
});
