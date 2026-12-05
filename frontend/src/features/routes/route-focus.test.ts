import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, vi, test } from "vitest";

import type { PlanResponse } from "@/shared/api/types";
import {
  createRouteFocusStore,
  drivenRouteId,
  EMPHASIS_RANK,
  HIDE_DELAY_MS,
  routeCard,
  routeFocus,
  viewedRoute,
  type PlaybackView,
  type RouteFocusStore,
} from "./route-focus.ts";

/** Routes A, B and C, with known weather; B is recommended. */
const PLAN = {
  routes: ["A", "B", "C"].map((id) => ({
    id,
    total_time_s: 3600,
    checkpoints: [{ risk_level: "low" }],
  })),
  recommendation: { route_id: "B" },
} as unknown as PlanResponse;

const IDLE: PlaybackView = { phase: "idle", mode: "all", routeId: null };
const DRIVE_A: PlaybackView = { phase: "playing", mode: "one", routeId: "A" };
const PLAY_ALL: PlaybackView = { phase: "playing", mode: "all", routeId: null };

const MAP_ANCHOR = { kind: "map", x: 10, y: 20 } as const;
const DOCK_ANCHOR = { kind: "dock", clientX: 300 } as const;

function focusOf(store: RouteFocusStore, playback: PlaybackView) {
  const { hovered, selectedId } = store.getState();
  return routeFocus(PLAN, {
    hoveredId: hovered?.routeId ?? null,
    selectedId,
    drivenId: drivenRouteId(playback),
  });
}

const emphases = (focus: ReturnType<typeof routeFocus>) =>
  Object.fromEntries([...focus].map(([id, f]) => [id, f.emphasis]));

describe("drivenRouteId", () => {
  test("is the Route of a `one` playback that is not idle", () => {
    assert.equal(drivenRouteId(DRIVE_A), "A");
    assert.equal(drivenRouteId({ ...DRIVE_A, phase: "intro" }), "A");
    assert.equal(drivenRouteId({ ...DRIVE_A, phase: "outro" }), "A");
  });

  test("is null when idle or during Play all", () => {
    assert.equal(drivenRouteId({ ...DRIVE_A, phase: "idle" }), null);
    assert.equal(drivenRouteId(PLAY_ALL), null);
  });
});

describe("viewedRoute", () => {
  test("is the selected Route while the plan has it, else the Recommended route", () => {
    assert.equal(viewedRoute(PLAN, "C").route.id, "C");
    assert.equal(viewedRoute(PLAN, "C").index, 2);
    assert.equal(viewedRoute(PLAN, null).route.id, "B");
    assert.equal(viewedRoute(PLAN, "gone").route.id, "B");
  });
});

describe("routeFocus", () => {
  test("orders hovered > selected > recommended > others", () => {
    const focus = routeFocus(PLAN, { hoveredId: "C", selectedId: "A", drivenId: null });
    assert.deepEqual(emphases(focus), { A: "selected", B: "recommended", C: "hovered" });
    assert.ok(EMPHASIS_RANK.hovered > EMPHASIS_RANK.selected);
    assert.ok(EMPHASIS_RANK.selected > EMPHASIS_RANK.recommended);
    assert.ok(EMPHASIS_RANK.recommended > EMPHASIS_RANK.other);
  });

  test("selecting the Recommended route, or one the plan lacks, emphasises no selection", () => {
    for (const selectedId of ["B", "gone", null]) {
      const focus = routeFocus(PLAN, { hoveredId: null, selectedId, drivenId: null });
      assert.deepEqual(emphases(focus), { A: "other", B: "recommended", C: "other" });
    }
  });

  test("the hovered Route wins over the selected one", () => {
    const focus = routeFocus(PLAN, { hoveredId: "A", selectedId: "A", drivenId: null });
    assert.equal(focus.get("A")?.emphasis, "hovered");
  });

  test("the Recommended route keeps its flag whatever its emphasis", () => {
    const focus = routeFocus(PLAN, { hoveredId: "B", selectedId: null, drivenId: null });
    assert.deepEqual(focus.get("B"), {
      emphasis: "hovered",
      recommended: true,
      driven: false,
      dimmed: false,
      pressed: true,
    });
  });

  test("lanes dim behind a non-recommended selection; the viewed lane is pressed", () => {
    const focus = routeFocus(PLAN, { hoveredId: null, selectedId: "C", drivenId: null });
    assert.deepEqual(
      [...focus].map(([id, f]) => [id, f.dimmed, f.pressed]),
      [
        ["A", true, false],
        ["B", true, false],
        ["C", false, true],
      ],
    );
  });

  test("with the Recommended route shown no lane dims", () => {
    const focus = routeFocus(PLAN, { hoveredId: "A", selectedId: null, drivenId: null });
    assert.ok([...focus.values()].every((f) => !f.dimmed));
    assert.equal(focus.get("B")?.pressed, true);
  });

  test("during a Drive the driven lane is pressed, the others dim, and nothing is hovered", () => {
    const focus = routeFocus(PLAN, { hoveredId: "C", selectedId: "A", drivenId: "A" });
    assert.deepEqual(emphases(focus), { A: "selected", B: "recommended", C: "other" });
    assert.deepEqual(
      [...focus].map(([id, f]) => [id, f.driven, f.dimmed, f.pressed]),
      [
        ["A", true, false, true],
        ["B", false, true, false],
        ["C", false, true, false],
      ],
    );
  });
});

describe("routeCard", () => {
  const card = { routeId: "A", anchor: MAP_ANCHOR };

  test("shows with its pins while idle", () => {
    assert.deepEqual(routeCard(PLAN, card, IDLE), { ...card, pins: true });
  });

  test("shows without pins during Play all", () => {
    assert.deepEqual(routeCard(PLAN, card, PLAY_ALL), { ...card, pins: false });
  });

  test("hides during a Drive, with no card, or for a Route the plan lacks", () => {
    assert.equal(routeCard(PLAN, card, DRIVE_A), null);
    assert.equal(routeCard(PLAN, null, IDLE), null);
    assert.equal(routeCard(PLAN, { ...card, routeId: "gone" }, IDLE), null);
  });
});

describe("createRouteFocusStore", () => {
  let playback: PlaybackView;
  let store: RouteFocusStore;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    playback = IDLE;
    store = createRouteFocusStore(() => playback);
  });
  afterEach(() => vi.useRealTimers());

  test("a map hover highlights the Route and shows its card at the pointer", () => {
    store.hover({ routeId: "A", source: "map", anchor: MAP_ANCHOR });
    assert.deepEqual(store.getState().hovered, { routeId: "A", source: "map" });
    assert.deepEqual(store.getState().card, { routeId: "A", anchor: MAP_ANCHOR });
    assert.equal(focusOf(store, playback).get("A")?.emphasis, "hovered");
  });

  test("leaving clears the highlight at once and hides the card after 140 ms", () => {
    store.hover({ routeId: "A", source: "map", anchor: MAP_ANCHOR });
    store.leave("map");
    assert.equal(store.getState().hovered, null);
    vi.advanceTimersByTime(HIDE_DELAY_MS - 1);
    assert.notEqual(store.getState().card, null);
    vi.advanceTimersByTime(1);
    assert.equal(store.getState().card, null);
  });

  test("leaving with `now` hides the card at once", () => {
    store.hover({ routeId: "A", source: "dock", anchor: DOCK_ANCHOR });
    store.leave("dock", { now: true });
    assert.equal(store.getState().card, null);
  });

  test("hovering another Route within 140 ms cancels the pending hide", () => {
    store.hover({ routeId: "A", source: "map", anchor: MAP_ANCHOR });
    store.leave("map");
    store.hover({ routeId: "C", source: "map", anchor: MAP_ANCHOR });
    vi.advanceTimersByTime(HIDE_DELAY_MS * 2);
    assert.deepEqual(store.getState().card, { routeId: "C", anchor: MAP_ANCHOR });
  });

  test("a leave clears only its own source's hover", () => {
    store.hover({ routeId: "A", source: "dock" });
    store.leave("map");
    assert.deepEqual(store.getState().hovered, { routeId: "A", source: "dock" });
    store.hover({ routeId: "C", source: "map", anchor: MAP_ANCHOR });
    store.leave("dock");
    assert.deepEqual(store.getState().hovered, { routeId: "C", source: "map" });
  });

  test("a hover without an anchor highlights without a card and hides another Route's card", () => {
    store.hover({ routeId: "A", source: "map", anchor: MAP_ANCHOR });
    store.hover({ routeId: "A", source: "switcher" });
    assert.deepEqual(store.getState().card, { routeId: "A", anchor: MAP_ANCHOR });
    store.hover({ routeId: "C", source: "switcher" });
    assert.equal(store.getState().card, null);
    assert.deepEqual(store.getState().hovered, { routeId: "C", source: "switcher" });
  });

  test("during a Drive hovering another Route on the map or a lane does nothing", () => {
    playback = DRIVE_A;
    store.hover({ routeId: "C", source: "map", anchor: MAP_ANCHOR });
    store.hover({ routeId: "B", source: "dock", anchor: DOCK_ANCHOR });
    assert.deepEqual(store.getState(), { hovered: null, selectedId: null, card: null });
    assert.ok([...focusOf(store, playback).values()].every((f) => f.emphasis !== "hovered"));
  });

  test("a hover during a Drive ends that source's earlier hover at once", () => {
    store.hover({ routeId: "C", source: "map", anchor: MAP_ANCHOR });
    playback = DRIVE_A;
    assert.equal(focusOf(store, playback).get("C")?.emphasis, "other");
    assert.equal(routeCard(PLAN, store.getState().card, playback), null);
    store.hover({ routeId: "B", source: "map", anchor: MAP_ANCHOR });
    assert.deepEqual(store.getState().hovered, null);
    assert.equal(store.getState().card, null);
  });

  test("during Play all hovering still highlights and shows the card", () => {
    playback = PLAY_ALL;
    store.hover({ routeId: "C", source: "dock", anchor: DOCK_ANCHOR });
    assert.equal(focusOf(store, playback).get("C")?.emphasis, "hovered");
    assert.deepEqual(routeCard(PLAN, store.getState().card, playback), {
      routeId: "C",
      anchor: DOCK_ANCHOR,
      pins: false,
    });
  });

  test("dismissCard hides the card at once and keeps the hover", () => {
    store.hover({ routeId: "A", source: "dock", anchor: DOCK_ANCHOR });
    store.dismissCard();
    assert.equal(store.getState().card, null);
    assert.deepEqual(store.getState().hovered, { routeId: "A", source: "dock" });
  });

  test("dropHover drops the hover, the card and a pending hide, and keeps the selection", () => {
    store.select(PLAN, "C");
    store.hover({ routeId: "A", source: "map", anchor: MAP_ANCHOR });
    store.dropHover();
    assert.deepEqual(store.getState(), { hovered: null, selectedId: "C", card: null });
    store.hover({ routeId: "A", source: "map", anchor: MAP_ANCHOR });
    store.leave("map");
    store.dropHover();
    store.hover({ routeId: "C", source: "map", anchor: MAP_ANCHOR });
    vi.advanceTimersByTime(HIDE_DELAY_MS);
    assert.notEqual(store.getState().card, null);
  });

  test("select keeps the id, even of the Recommended route", () => {
    store.select(PLAN, "B");
    assert.equal(store.getState().selectedId, "B");
    store.select(PLAN, "A");
    assert.equal(store.getState().selectedId, "A");
  });

  test("a second toggle on the selected lane goes back to the Recommended route", () => {
    store.select(PLAN, "A", { toggle: true });
    assert.equal(store.getState().selectedId, "A");
    store.select(PLAN, "A", { toggle: true });
    assert.equal(store.getState().selectedId, "B");
    store.select(PLAN, "B", { toggle: true });
    assert.equal(store.getState().selectedId, "B");
  });

  test("without toggle a second select keeps the Route", () => {
    store.select(PLAN, "A");
    store.select(PLAN, "A");
    assert.equal(store.getState().selectedId, "A");
  });

  test("the selection is locked while any playback runs", () => {
    store.select(PLAN, "A");
    for (const running of [DRIVE_A, PLAY_ALL, { ...PLAY_ALL, phase: "outro" } as const]) {
      playback = running;
      store.select(PLAN, "C");
      assert.equal(store.getState().selectedId, "A");
    }
  });

  test("clearSelection goes back to the Recommended route", () => {
    store.select(PLAN, "C");
    store.clearSelection();
    assert.equal(store.getState().selectedId, null);
  });
});
