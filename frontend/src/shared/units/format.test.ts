import assert from "node:assert/strict";
import { test } from "node:test";

import {
  distance,
  intervalLabel,
  levelDistance,
  milepost,
  precipRate,
  speed,
  withoutForecast,
  weight,
} from "./format.ts";

test("distance reads in mi or km, whole numbers", () => {
  assert.equal(distance(987, "us"), "987 mi");
  assert.equal(distance(987, "metric"), "1,588 km");
});

test("Level distances keep one decimal", () => {
  assert.equal(levelDistance(1043.1, "us"), "1,043.1 mi");
  assert.equal(levelDistance(0, "metric"), "0.0 km");
  assert.equal(levelDistance(10, "metric"), "16.1 km");
});

test("a milepost names the unit first", () => {
  assert.equal(milepost(1234.4, "us"), "mile 1,234");
  assert.equal(milepost(100, "metric"), "km 161");
});

test("weight in lb or kg", () => {
  assert.equal(weight(42_000, "us"), "42,000 lb");
  assert.equal(weight(42_000, "metric"), "19,051 kg");
});

test("speed in mph or km/h", () => {
  assert.equal(speed(41, "us"), "41 mph");
  assert.equal(speed(41, "metric"), "66 km/h");
  assert.equal(speed(35.25, "us", 1), "35.3 mph");
});

test("rain in in/hr or mm/hr, snow in in/hr or cm/hr", () => {
  assert.equal(precipRate(0.1, "us", "rain"), "0.10 in/hr");
  assert.equal(precipRate(0.1, "metric", "rain"), "2.5 mm/hr");
  assert.equal(precipRate(1.2, "us", "snow"), "1.2 in/hr");
  assert.equal(precipRate(1.2, "metric", "snow"), "3.0 cm/hr");
});

test("Sampling interval labels convert the same server values", () => {
  assert.deepEqual(
    ([10, 25, 50] as const).map((mi) => intervalLabel(mi, "metric")),
    ["16 km", "40 km", "80 km"],
  );
  assert.equal(intervalLabel(25, "us"), "25 mi");
});

test("Unknown miles read as Level miles, keeping a small share visible", () => {
  assert.equal(withoutForecast(512.3, "us"), "512.3 mi without forecast");
  assert.equal(withoutForecast(1043.06, "us"), "1,043.1 mi without forecast");
  assert.equal(withoutForecast(0.4, "us"), "0.4 mi without forecast");
  assert.equal(withoutForecast(512.3, "metric"), "824.5 km without forecast");
});
