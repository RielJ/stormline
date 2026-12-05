import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";

import type { PlanRequest } from "@/shared/api/types";

import { DEFAULT_TRIP, planRequestOf, useTripStore, type TripInputs } from "./trip-store.ts";

const WOODRIDGE = { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 };
const DENVER = { label: "Denver, CO", lat: 39.7392, lon: -104.9903 };
const OMAHA = { label: "Omaha, NE", lat: 41.2565, lon: -95.9345 };

const TRIP: Partial<TripInputs> = {
  origin: WOODRIDGE,
  destination: DENVER,
  departureLocal: "2026-12-03T08:00",
  loadLb: 42_000,
};

const store = () => useTripStore.getState();

beforeEach(() => {
  useTripStore.setState({
    ...DEFAULT_TRIP,
    submitted: null,
    plannedId: null,
    previous: null,
    draft: null,
    requestedMode: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

test("filling the Trip submits nothing until planTrip", () => {
  store().setTrip(TRIP);
  assert.equal(store().submitted, null);

  assert.equal(store().planTrip(), true);
  const first = store().submitted;
  assert.ok(first);
  assert.deepEqual(first.request, planRequestOf(store()));
  assert.equal(first.demo, null);

  // A later field edit changes the committed Trip, not the submitted snapshot.
  store().setTrip({ loadLb: 30_000 });
  assert.equal(store().submitted, first);
  assert.equal(store().submitted?.request.load_lb, 42_000);
});

test("planTrip refuses an incomplete Trip and submits nothing", () => {
  store().setTrip({ origin: WOODRIDGE, destination: DENVER, departureLocal: "2026-12-03T08:00" });
  assert.equal(store().planTrip(), false);
  assert.equal(store().submitted, null);
});

test("each planning action is one new submission, even with an unchanged Trip", () => {
  store().setTrip(TRIP);
  store().planTrip();
  const first = store().submitted;
  assert.ok(first);

  assert.equal(store().replanTrip(), true);
  const second = store().submitted;
  assert.ok(second);
  assert.notEqual(second.id, first.id);
  assert.deepEqual(second.request, first.request);

  store().planTrip();
  const third = store().submitted;
  assert.ok(third);
  assert.notEqual(third.id, second.id);
});

test("replanTrip resubmits the submitted snapshot, not later edits", () => {
  store().setTrip(TRIP);
  store().planTrip();
  // Plan Trip may replay a Recorded Trip; Update forecast and Retry always plan fresh.
  assert.equal(store().submitted?.live, false);
  store().setTrip({ loadLb: 10_000 });
  store().replanTrip();
  assert.equal(store().submitted?.request.load_lb, 42_000);
  assert.equal(store().submitted?.live, true);
});

test("an open draft leaves the Trip and its plan alone, and Cancel restores them", () => {
  store().setTrip(TRIP);
  store().planTrip();
  const planned = store().submitted;
  assert.ok(planned);
  store().markPlanned(planned.id);

  store().openDraft("submitted");
  assert.deepEqual(store().draft, { ...DEFAULT_TRIP, ...TRIP });
  store().setDraft({ destination: OMAHA, loadLb: 20_000 });
  assert.equal(store().destination, DENVER);
  assert.equal(store().submitted, planned);

  store().cancelDraft();
  assert.equal(store().draft, null);
  assert.equal(store().submitted, planned);
  assert.equal(store().plannedId, planned.id);
  assert.equal(store().destination, DENVER);
  assert.equal(store().loadLb, 42_000);
});

test("an empty draft starts with no places and no Load weight", () => {
  store().setTrip(TRIP);
  store().planTrip();
  store().openDraft("empty");
  assert.deepEqual(store().draft, DEFAULT_TRIP);
  assert.equal(store().draft?.loadLb, null);
});

test("after a failure the submitted draft prefills the Trip that failed", () => {
  store().setTrip(TRIP);
  store().planTrip();
  // The plan never arrives (it failed), and the Trip is edited afterwards.
  store().setTrip({ loadLb: 1_000 });
  store().openDraft("submitted");
  assert.equal(store().draft?.loadLb, 42_000);
});

test("committing the draft commits and submits it, with no plan shown yet", () => {
  store().setTrip(TRIP);
  store().planTrip();
  const planned = store().submitted;
  assert.ok(planned);
  store().markPlanned(planned.id);

  store().openDraft("submitted");
  store().setDraft({ destination: OMAHA });
  assert.equal(store().commitDraft(), true);

  assert.equal(store().draft, null);
  assert.equal(store().destination, OMAHA);
  assert.equal(store().submitted?.request.destination, OMAHA);
  assert.notEqual(store().submitted?.id, planned.id);
  assert.equal(store().plannedId, null);
});

test("an incomplete draft does not commit", () => {
  store().openDraft("empty");
  assert.equal(store().commitDraft(), false);
  assert.notEqual(store().draft, null);
  assert.equal(store().submitted, null);
});

test("a failed re-plan keeps the last planned submission for explicit recovery", () => {
  store().setTrip(TRIP);
  store().planTrip();
  const planned = store().submitted;
  assert.ok(planned);
  store().markPlanned(planned.id);

  store().setTrip({ destination: OMAHA });
  store().planTrip();
  assert.equal(store().previous, planned);

  assert.equal(store().recoverPrevious(), true);
  assert.equal(store().submitted, planned);
  assert.equal(store().plannedId, planned.id);
  assert.equal(store().destination, DENVER);
  assert.equal(store().previous, null);
});

test("a successful re-plan drops the recovery copy", () => {
  store().setTrip(TRIP);
  store().planTrip();
  const first = store().submitted;
  assert.ok(first);
  store().markPlanned(first.id);
  store().replanTrip();
  const second = store().submitted;
  assert.ok(second);
  store().markPlanned(second.id);
  assert.equal(store().previous, null);
  assert.equal(store().recoverPrevious(), false);
});

test("Reset clears the Trip, every submission and the draft, and asks for Describe mode", () => {
  store().setTrip({ ...TRIP, hosDrivenH: 4 });
  store().planTrip();
  const planned = store().submitted;
  assert.ok(planned);
  store().markPlanned(planned.id);
  store().replanTrip();
  store().openDraft("submitted");

  store().resetSession();
  const s = store();
  assert.equal(s.origin, null);
  assert.equal(s.destination, null);
  assert.equal(s.departureLocal, null);
  assert.equal(s.loadLb, null);
  assert.equal(s.hosDrivenH, 0);
  assert.equal(s.submitted, null);
  assert.equal(s.plannedId, null);
  assert.equal(s.previous, null);
  assert.equal(s.draft, null);
  assert.equal(s.requestedMode, "describe");

  store().clearRequestedMode();
  assert.equal(store().requestedMode, null);
});

/** A recorded demo request: its departure is the recorded one, not the next full hour. */
const DEMO_REQUEST: PlanRequest = {
  origin: WOODRIDGE,
  destination: DENVER,
  departure_local: "2026-12-01T17:00",
  load_lb: 38_000,
  interval_mi: 50,
  hos: true,
  hos_driven_h: 0,
  hos_since_break_h: 0,
};

test("runDemo commits the recorded request as is and submits it once as that demo", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-03T13:20:00Z"));

  store().runDemo({ id: "woodridge-denver", request: DEMO_REQUEST });

  const submitted = store().submitted;
  assert.ok(submitted);
  assert.equal(submitted.demo, "woodridge-denver");
  assert.deepEqual(submitted.request, DEMO_REQUEST);
  assert.equal("demo" in submitted.request, false);
  assert.equal(store().departureLocal, "2026-12-01T17:00");
  assert.equal(store().loadLb, 38_000);
});

test("a re-plan of a demo stays a demo; planning a user Trip is not one", () => {
  store().runDemo({ id: "chicago-dallas", request: DEMO_REQUEST });
  store().replanTrip();
  assert.equal(store().submitted?.demo, "chicago-dallas");
  store().planTrip();
  assert.equal(store().submitted?.demo, null);
});
