import assert from "node:assert/strict";
import { test } from "vitest";

import { normalizeSearch, primaryActionOf, searchQueryOf, swappedSearch } from "./editor-store.ts";

test("a search is trimmed, lower-cased and single-spaced, so a repeat hits the cache", () => {
  assert.equal(normalizeSearch("  Denver,   CO "), "denver, co");
});

test("Enter sends nothing below three characters", () => {
  assert.equal(searchQueryOf("De"), null);
  assert.equal(searchQueryOf("  De  "), null);
  assert.equal(searchQueryOf("Den"), "den");
});

test("swap moves each field's typed text and results to the other field", () => {
  const origin = { text: "Woodr", query: "woodr" };
  const destination = { text: null, query: null };
  assert.deepEqual(swappedSearch({ origin, destination }), {
    origin: destination,
    destination: origin,
  });
});

test("only a submitted Trip opened as submitted is re-planned", () => {
  assert.equal(primaryActionOf({ prefill: "submitted", hasSubmission: true }), "Re-plan Trip");
  assert.equal(primaryActionOf({ prefill: "submitted", hasSubmission: false }), "Plan Trip");
  assert.equal(primaryActionOf({ prefill: "empty", hasSubmission: true }), "Plan Trip");
});
