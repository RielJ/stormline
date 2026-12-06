import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { cameraPads, dockReachFor, fitPadding } from "@/shared/layout/layout-metrics";

describe("dockReachFor", () => {
  test("the expanded desktop dock reaches its height plus the gap", () => {
    assert.equal(dockReachFor(false), 232);
    assert.equal(dockReachFor(false, false), 232);
  });

  test("a collapsed desktop dock reaches its control bar plus the gap", () => {
    assert.equal(dockReachFor(false, true), 62);
  });

  test("the phone dock never collapses", () => {
    assert.equal(dockReachFor(true, true), dockReachFor(true, false));
    assert.equal(dockReachFor(true), dockReachFor(true, false));
  });
});

describe("cameraPads", () => {
  test("desktop frames the overview between the cards and above the 232 px dock", () => {
    const pads = cameraPads({ width: 1280, height: 800 });
    assert.deepEqual(pads.idle, { top: 80, bottom: 272, left: 456, right: 400 });
    assert.deepEqual(pads.cine, { top: 90, bottom: 282, left: 90, right: 90 });
    assert.deepEqual(pads.follow, { top: 160, bottom: 232, left: 0, right: 0 });
  });

  test("a phone frames above the 158 px dock and the sheet's peek", () => {
    const pads = cameraPads({ width: 390, height: 844 });
    assert.deepEqual(pads.idle, { top: 72, bottom: 306, left: 24, right: 24 });
    assert.deepEqual(pads.follow, { top: 140, bottom: 158, left: 0, right: 0 });
  });

  test("767 px wide is still a phone and 768 px is desktop", () => {
    assert.equal(cameraPads({ width: 767, height: 800 }).idle.left, 24);
    assert.equal(cameraPads({ width: 768, height: 800 }).idle.left, 456);
  });
});

describe("fitPadding", () => {
  const idle = { top: 80, bottom: 272, left: 456, right: 400 };

  test("a roomy map keeps the padding", () => {
    assert.deepEqual(fitPadding(idle, { width: 1920, height: 1080 }), idle);
  });

  test("a narrow map shrinks the sides in proportion to 60% of its width", () => {
    const fitted = fitPadding(idle, { width: 1000, height: 800 });
    assert.equal(Math.round(fitted.left + fitted.right), 600);
    assert.equal(Math.round(fitted.left), 320);
    assert.equal(fitted.top, 80);
    assert.equal(fitted.bottom, 272);
  });

  test("a short map shrinks top and bottom the same way", () => {
    const fitted = fitPadding(idle, { width: 1920, height: 400 });
    assert.equal(Math.round(fitted.top + fitted.bottom), 240);
    assert.equal(fitted.left, 456);
  });
});
