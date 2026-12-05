import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { placeAboveDock, placeBeside, placeNear } from "./route-card-placement.ts";

const container = { width: 1280, height: 800 };
const card = { width: 320, height: 200 };

describe("placeNear", () => {
  test("puts the card 18 px right of the pointer, centred on it", () => {
    assert.deepEqual(placeNear({ pointer: { x: 400, y: 300 }, container, card, dockHeight: 0 }), {
      x: 418,
      y: 200,
    });
  });

  test("flips the card to the pointer's left when it would pass the right edge less 8 px", () => {
    // 900 + 18 + 320 = 1238 still fits within 1272; 940 + 18 + 320 = 1278 does not.
    assert.equal(placeNear({ pointer: { x: 900, y: 300 }, container, card, dockHeight: 0 }).x, 918);
    assert.equal(placeNear({ pointer: { x: 940, y: 300 }, container, card, dockHeight: 0 }).x, 602);
  });

  test("keeps the card 8 px inside the top and left edges", () => {
    assert.deepEqual(placeNear({ pointer: { x: 0, y: 20 }, container, card, dockHeight: 0 }), {
      x: 18,
      y: 8,
    });
    // A narrow map: flipped left of the pointer would start off-screen.
    assert.equal(
      placeNear({
        pointer: { x: 100, y: 300 },
        container: { width: 400, height: 800 },
        card,
        dockHeight: 0,
      }).x,
      8,
    );
  });

  test("keeps the card's bottom 8 px above the dock", () => {
    // v6's dock: 232 px. The lowest top is 800 - 232 - 200 - 8 = 360.
    assert.equal(
      placeNear({ pointer: { x: 400, y: 700 }, container, card, dockHeight: 232 }).y,
      360,
    );
    assert.equal(placeNear({ pointer: { x: 400, y: 790 }, container, card, dockHeight: 0 }).y, 592);
  });

  test("a card taller than the room above the dock keeps its top edge on screen", () => {
    assert.equal(
      placeNear({
        pointer: { x: 400, y: 300 },
        container: { width: 1280, height: 400 },
        card: { width: 320, height: 300 },
        dockHeight: 232,
      }).y,
      8,
    );
  });
});

describe("placeAboveDock", () => {
  test("centres the card on the pointer, 8 px above the dock", () => {
    assert.deepEqual(placeAboveDock({ pointerX: 640, container, card, dockHeight: 232 }), {
      x: 480,
      y: 360,
    });
  });

  test("keeps the card 8 px inside the left and right edges", () => {
    assert.equal(placeAboveDock({ pointerX: 20, container, card, dockHeight: 232 }).x, 8);
    assert.equal(placeAboveDock({ pointerX: 1270, container, card, dockHeight: 232 }).x, 952);
  });
});

describe("placeBeside", () => {
  test("puts the card 18 px left of the surface, centred on the pointer", () => {
    assert.deepEqual(
      placeBeside({
        pointerY: 300,
        clear: { left: 896, right: 1264 },
        container,
        card,
        dockHeight: 0,
      }),
      { x: 558, y: 200 },
    );
  });

  test("goes right of the surface when its left has no room", () => {
    assert.equal(
      placeBeside({
        pointerY: 300,
        clear: { left: 100, right: 400 },
        container,
        card,
        dockHeight: 0,
      }).x,
      418,
    );
  });

  test("stays inside the container and above the dock", () => {
    const placed = placeBeside({
      pointerY: 790,
      clear: { left: 100, right: 1100 },
      container,
      card,
      dockHeight: 232,
    });
    assert.deepEqual(placed, { x: 952, y: 360 });
  });
});
