import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { formatEta } from "@/features/checkpoints/format-eta";

/** ICU may put a narrow no-break space before AM/PM; compare with plain spaces. */
const plain = (text: string) => text.replace(/\s/g, " ");

describe("formatEta", () => {
  test("a UTC instant as wall-clock time in the Checkpoint's zone, with the zone", () => {
    const eta = formatEta({ etaUtc: "2026-12-03T16:15:00Z", timeZone: "America/Chicago" });
    assert.equal(plain(eta), "Thu, Dec 3, 10:15 AM CST");
  });

  test("the same instant in another zone crosses into the next day", () => {
    const eta = formatEta({ etaUtc: "2026-12-04T05:30:00Z", timeZone: "America/Denver" });
    assert.equal(plain(eta), "Thu, Dec 3, 10:30 PM MST");
  });
});
