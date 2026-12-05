import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { DOCK_HEADER_PX, dockReachFor } from "@/shared/layout/layout-metrics";

describe("dockReachFor", () => {
  test("the expanded desktop dock reaches its height plus the gap", () => {
    assert.equal(dockReachFor(false), 232);
    assert.equal(dockReachFor(false, false), 232);
  });

  test("a collapsed desktop dock reaches its control bar plus the gap", () => {
    assert.equal(dockReachFor(false, true), 62);
    assert.equal(dockReachFor(false, true), DOCK_HEADER_PX + 12);
  });

  test("the phone dock never collapses", () => {
    assert.equal(dockReachFor(true, true), dockReachFor(true, false));
    assert.equal(dockReachFor(true), dockReachFor(true, false));
  });
});
