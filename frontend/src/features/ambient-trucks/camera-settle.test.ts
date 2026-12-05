import { expect, test } from "vitest";

import { createCameraSettle, SETTLE_MS } from "./camera-settle.ts";

test("a still camera is never moving and never settles", () => {
  const camera = createCameraSettle();
  expect(camera.moving(0)).toBe(false);
  expect(camera.settled(1000)).toBe(false);
});

test("the camera settles once, SETTLE_MS after the last movement", () => {
  const camera = createCameraSettle();
  camera.moved(100);
  expect(camera.moving(100 + SETTLE_MS - 1)).toBe(true);
  expect(camera.settled(100 + SETTLE_MS - 1)).toBe(false);
  expect(camera.moving(100 + SETTLE_MS)).toBe(false);
  expect(camera.settled(100 + SETTLE_MS)).toBe(true);
  expect(camera.settled(100 + SETTLE_MS + 16)).toBe(false);
});

test("continuous movement (a drag, a wheel zoom) keeps resetting the wait", () => {
  const camera = createCameraSettle();
  let settles = 0;
  for (let t = 0; t < 3000; t += 16) {
    if (t < 2000 && t % 100 === 0) camera.moved(t);
    if (camera.settled(t)) settles++;
    if (t < 2000) expect(camera.moving(t)).toBe(true);
  }
  expect(settles).toBe(1);
});

test("a second move after settling starts a new wait", () => {
  const camera = createCameraSettle();
  camera.moved(0);
  expect(camera.settled(SETTLE_MS)).toBe(true);
  camera.moved(1000);
  expect(camera.moving(1000 + 10)).toBe(true);
  expect(camera.settled(1000 + SETTLE_MS)).toBe(true);
});
