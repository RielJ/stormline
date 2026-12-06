import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { boundsOf } from "@/shared/map/bounds";

describe("boundsOf", () => {
  test("the west-south and east-north corners of every position", () => {
    const woodridge: [number, number] = [-88.05, 41.75];
    const denver: [number, number] = [-104.99, 39.74];
    const omaha: [number, number] = [-95.93, 41.26];
    assert.deepEqual(boundsOf([woodridge, denver, omaha]), [
      [-104.99, 39.74],
      [-88.05, 41.75],
    ]);
  });

  test("a single position is a zero-size box", () => {
    assert.deepEqual(boundsOf([[1, 2]]), [
      [1, 2],
      [1, 2],
    ]);
  });

  test("no positions has no box", () => {
    assert.equal(boundsOf([]), null);
  });
});
