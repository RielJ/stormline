import assert from "node:assert/strict";
import { test } from "vitest";

import type { PlanRequest } from "@/shared/api/types";
import { readTripLink, tripFromSearch } from "@/features/trip-form/url-trip";
import { shareUrl } from "./share-url.ts";

const REQUEST: PlanRequest = {
  origin: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
  destination: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
  departure_local: "2026-12-03T08:00",
  load_lb: 42000,
  interval_mi: 50,
  hos: true,
  hos_driven_h: 3,
  hos_since_break_h: 1.5,
};

const LOCATION = { origin: "https://stormline.example", pathname: "/" };

test("the link carries every Trip input of the snapshot", () => {
  const url = new URL(shareUrl({ request: REQUEST, location: LOCATION }));
  assert.equal(url.origin, "https://stormline.example");
  assert.equal(url.pathname, "/");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    from: "Woodridge, IL",
    from_at: "41.747,-88.0503",
    to: "Denver, CO",
    to_at: "39.7392,-104.9903",
    depart: "2026-12-03T08:00",
    load: "42000",
    interval: "50",
    hos: "1",
    driven: "3",
    since_break: "1.5",
  });
});

test("opening the link reads back the same complete Trip", () => {
  const url = new URL(shareUrl({ request: REQUEST, location: LOCATION }));
  const link = readTripLink(url.search);
  assert.equal(link.kind, "complete");
  assert.deepEqual(tripFromSearch(url.search), {
    origin: REQUEST.origin,
    destination: REQUEST.destination,
    departureLocal: REQUEST.departure_local,
    loadLb: REQUEST.load_lb,
    intervalMi: REQUEST.interval_mi,
    hos: REQUEST.hos,
    hosDrivenH: REQUEST.hos_driven_h,
    hosSinceBreakH: REQUEST.hos_since_break_h,
  });
});

test("Hours of Service off and a rested driver stay explicit and short", () => {
  const request = { ...REQUEST, hos: false, hos_driven_h: 0, hos_since_break_h: 0 };
  const url = new URL(shareUrl({ request, location: LOCATION }));
  assert.equal(url.searchParams.get("hos"), "0");
  assert.equal(url.searchParams.has("driven"), false);
  assert.equal(url.searchParams.has("since_break"), false);
});

test("the page path is kept; units, other query values and the hash are not part of it", () => {
  const url = shareUrl({
    request: REQUEST,
    location: { origin: "https://stormline.example", pathname: "/app/" },
  });
  assert.match(url, /^https:\/\/stormline\.example\/app\/\?from=/);
  assert.doesNotMatch(url, /units|#/);
});
