import assert from "node:assert/strict";
import { test } from "vitest";

import { rovingIndex } from "./chooser-keys.ts";
import { HERO_ENTER, HERO_EXIT, HERO_PARTS } from "./landing-sequences.ts";
import {
  enterPlanner,
  landingAtLoad,
  openDemoChooser,
  showLanding,
  useLandingStore,
} from "./landing-store.ts";

const PLACES =
  "from=Woodridge%2C+IL&from_at=41.747,-88.0503&to=Denver%2C+CO&to_at=39.7392,-104.9903";

test("a page with no Trip values shows the landing", () => {
  assert.equal(landingAtLoad(""), true);
  assert.equal(landingAtLoad("?"), true);
  assert.equal(landingAtLoad("?utm_source=mail"), true);
});

test("any Trip value in the URL skips the landing, complete or not", () => {
  assert.equal(landingAtLoad(`?${PLACES}&depart=2026-12-03T08:00&load=42000`), false);
  assert.equal(landingAtLoad("?from=Woodridge%2C+IL"), false);
  assert.equal(landingAtLoad("?load=heavy"), false);
});

test("entering the planner hides the landing and closes the chooser", () => {
  openDemoChooser();
  assert.deepEqual(pick(), { entered: false, chooserOpen: true });
  enterPlanner();
  assert.deepEqual(pick(), { entered: true, chooserOpen: false });
  assert.equal(useLandingStore.getState().exit, "cut");
  enterPlanner({ exit: "demo" });
  assert.equal(useLandingStore.getState().exit, "demo");
});

test("showLanding brings the landing back with the chooser closed", () => {
  enterPlanner();
  showLanding();
  assert.deepEqual(pick(), { entered: false, chooserOpen: false });
});

test("Up and Down wrap through the presets; Home and End jump to the ends", () => {
  assert.equal(rovingIndex({ key: "ArrowDown", current: 0, count: 4 }), 1);
  assert.equal(rovingIndex({ key: "ArrowDown", current: 3, count: 4 }), 0);
  assert.equal(rovingIndex({ key: "ArrowUp", current: 0, count: 4 }), 3);
  assert.equal(rovingIndex({ key: "Home", current: 2, count: 4 }), 0);
  assert.equal(rovingIndex({ key: "End", current: 0, count: 4 }), 3);
});

test("with focus outside the presets, Down goes to the first and Up to the last", () => {
  assert.equal(rovingIndex({ key: "ArrowDown", current: -1, count: 4 }), 0);
  assert.equal(rovingIndex({ key: "ArrowUp", current: -1, count: 4 }), 3);
});

test("other keys and an empty list are left alone", () => {
  assert.equal(rovingIndex({ key: "Tab", current: 0, count: 4 }), null);
  assert.equal(rovingIndex({ key: "ArrowDown", current: 0, count: 0 }), null);
});

function pick() {
  const { entered, chooserOpen } = useLandingStore.getState();
  return { entered, chooserOpen };
}

function orderOf(sequence: readonly { at: number; target: string }[]): string[] {
  return sequence.toSorted((a, b) => a.at - b.at).map((s) => s.target);
}

test("the hero enters top to bottom and leaves in reverse order", () => {
  assert.deepEqual(orderOf(HERO_ENTER), [...HERO_PARTS]);
  assert.deepEqual(orderOf(HERO_EXIT), HERO_PARTS.toReversed());
});
