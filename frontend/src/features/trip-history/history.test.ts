import assert from "node:assert/strict";
import { test } from "node:test";

import { addRecentTrip, parseRecentTrips, savedAgo, type RecentTrip } from "./history.ts";

function trip(from: string, to: string, extra = "", savedAt = 0): RecentTrip {
  return {
    search: `from=${from}&to=${to}&depart=2026-12-03T08:00&load=42000${extra}`,
    label: `${from} → ${to}`,
    timeZone: "America/Chicago",
    savedAt,
  };
}

test("a new Trip goes first", () => {
  const list = addRecentTrip([trip("A", "B", "", 1)], trip("C", "D", "", 2));
  assert.deepEqual(
    list.map((t) => t.label),
    ["C → D", "A → B"],
  );
});

test("planning the same Trip again moves it to the top instead of adding a copy", () => {
  const list = addRecentTrip([trip("A", "B", "", 1), trip("C", "D", "", 2)], trip("C", "D", "", 3));
  assert.deepEqual(
    list.map((t) => [t.label, t.savedAt]),
    [
      ["C → D", 3],
      ["A → B", 1],
    ],
  );
});

test("only the departure differs: still the same Trip", () => {
  const later = {
    ...trip("A", "B", "", 2),
    search: trip("A", "B").search.replace("08:00", "15:00"),
  };
  assert.equal(addRecentTrip([trip("A", "B", "", 1)], later).length, 1);
});

test("a different load or option is a different Trip", () => {
  assert.equal(addRecentTrip([trip("A", "B")], trip("A", "B", "&hos=0")).length, 2);
});

test("the list keeps the newest 8", () => {
  let list: RecentTrip[] = [];
  for (let i = 0; i < 10; i++) list = addRecentTrip(list, trip(`O${i}`, "D", "", i));
  assert.equal(list.length, 8);
  assert.equal(list[0]?.label, "O9 → D");
  assert.equal(list.at(-1)?.label, "O2 → D");
});

test("stored data that is not a list of Trips reads as an empty history", () => {
  for (const bad of [null, "nope", 42, {}, { trips: "x" }]) {
    assert.deepEqual(parseRecentTrips(bad), []);
  }
});

test("bad entries are dropped, good ones kept", () => {
  const good = trip("A", "B", "", 5);
  const parsed = parseRecentTrips([good, { label: "no search" }, null, { ...good, savedAt: "x" }]);
  assert.deepEqual(parsed, [good]);
});

test("a stored list longer than 8 is cut to 8", () => {
  const many = Array.from({ length: 12 }, (_, i) => trip(`O${i}`, "D", "", i));
  assert.equal(parseRecentTrips(many).length, 8);
});

test("saved time reads as a relative phrase", () => {
  const now = Date.UTC(2026, 11, 3, 14);
  assert.equal(savedAgo(now - 20_000, now), "just now");
  assert.equal(savedAgo(now - 5 * 60_000, now), "5 minutes ago");
  assert.equal(savedAgo(now - 2 * 3_600_000, now), "2 hours ago");
  assert.equal(savedAgo(now - 86_400_000, now), "yesterday");
});
