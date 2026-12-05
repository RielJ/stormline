import assert from "node:assert/strict";
import { test } from "vitest";

import type { InterpretResponse, PlaceCandidate } from "@/shared/api/types";
import { DEFAULT_TRIP, type TripInputs } from "@/features/trip-form/trip-store";

import {
  candidatesToChoose,
  chooseCandidate,
  fieldIssues,
  interpretRequestOf,
  isPlannable,
  mergeInterpretation,
  promptDerived,
  selectedCandidate,
  showsProposal,
} from "./proposal.ts";

const WOODRIDGE = { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 };
const DENVER = { label: "Denver, CO", lat: 39.7392, lon: -104.9903 };

function candidate(place: typeof WOODRIDGE, extra: Partial<PlaceCandidate> = {}): PlaceCandidate {
  return {
    ...place,
    country: "US",
    timezone: "America/Chicago",
    departure_local: null,
    departure_error: null,
    ...extra,
  };
}

/** The response for a text that names nothing; each test lays its own values over it. */
function response(over: Partial<InterpretResponse> = {}): InterpretResponse {
  return {
    request_id: "req-1",
    source: "groq",
    proposal: {
      origin: null,
      destination: null,
      departure_local: null,
      load_lb: null,
      load_display: null,
      interval_mi: 25,
      hos: true,
      hos_driven_h: 0,
      hos_since_break_h: 0,
      units: "us",
    },
    origin: { text: null, status: "missing", candidates: [] },
    destination: { text: null, status: "missing", candidates: [] },
    from_text: [],
    missing: ["origin", "destination", "departure_local", "load_lb"],
    invalid: [],
    ...over,
  };
}

const NEXT_HOUR = (timeZone: string) => `next-hour@${timeZone}`;

const SUBMITTED: TripInputs = {
  ...DEFAULT_TRIP,
  origin: WOODRIDGE,
  destination: DENVER,
  departureLocal: "2026-12-03T08:00",
  loadLb: 42_000,
  intervalMi: 10,
  hos: false,
};

test("the request sends the text, the time, the global units and the draft's Trip details", () => {
  const body = interpretRequestOf({
    text: "Woodridge to Denver",
    now: new Date("2026-12-03T13:30:00Z"),
    units: "metric",
    draft: { ...SUBMITTED, hos: true, hosDrivenH: 3, hosSinceBreakH: 2 },
  });
  assert.deepEqual(body, {
    text: "Woodridge to Denver",
    now: "2026-12-03T13:30:00.000Z",
    units: "metric",
    advanced: { interval_mi: 10, hos: true, hos_driven_h: 3, hos_since_break_h: 2 },
  });
});

test("fields the text omits keep the draft's values; mentioned ones change", () => {
  const { draft } = mergeInterpretation({
    draft: SUBMITTED,
    response: response({
      proposal: { ...response().proposal, load_lb: 30_000, interval_mi: 25, hos: true },
      from_text: ["load_lb"],
      missing: ["origin", "destination", "departure_local"],
    }),
    defaultDeparture: NEXT_HOUR,
  });
  // Only the Load weight was in the text; the proposal's copied Trip details are not used.
  assert.deepEqual(draft, { ...SUBMITTED, loadLb: 30_000 });
});

test("a missing required field the draft already has raises no note and stays plannable", () => {
  const { draft, interpretation } = mergeInterpretation({
    draft: SUBMITTED,
    response: response({
      proposal: { ...response().proposal, load_lb: 30_000 },
      from_text: ["load_lb"],
      missing: ["origin", "destination", "departure_local"],
    }),
    defaultDeparture: NEXT_HOUR,
  });
  assert.deepEqual(fieldIssues({ draft, interpretation }), {});
  assert.equal(isPlannable({ draft, interpretation }), true);
});

test("on an empty draft, each missing required field is named and planning waits", () => {
  const { draft, interpretation } = mergeInterpretation({
    draft: DEFAULT_TRIP,
    response: response({
      proposal: { ...response().proposal, origin: WOODRIDGE },
      origin: { text: "Woodridge", status: "matched", candidates: [candidate(WOODRIDGE)] },
      from_text: ["origin"],
      missing: ["destination", "departure_local", "load_lb"],
    }),
    defaultDeparture: NEXT_HOUR,
  });
  // A matched origin with no time in the text departs at its next full hour, as in Map mode.
  assert.equal(draft.departureLocal, "next-hour@America/Chicago");
  assert.deepEqual(fieldIssues({ draft, interpretation }), {
    destination: "Your text names no destination.",
    load_lb: "Your text gives no Load weight.",
  });
  assert.equal(isPlannable({ draft, interpretation }), false);
});

test("prompt-derived marks cover the text's values until the user changes them", () => {
  const { draft, interpretation } = mergeInterpretation({
    draft: SUBMITTED,
    response: response({
      proposal: { ...response().proposal, load_lb: 30_000, interval_mi: 50, units: "metric" },
      from_text: ["load_lb", "interval_mi", "units"],
    }),
    defaultDeparture: NEXT_HOUR,
  });
  assert.deepEqual([...promptDerived({ draft, units: "metric", interpretation })].toSorted(), [
    "interval_mi",
    "load_lb",
    "units",
  ]);
  // The user edits the Load weight and switches units back: those marks go.
  const edited = { ...draft, loadLb: 31_000 };
  assert.deepEqual(
    [...promptDerived({ draft: edited, units: "us", interpretation })],
    ["interval_mi"],
  );
});

test("a submitted Trip shown in Describe has no prompt-derived marks", () => {
  assert.equal(promptDerived({ draft: SUBMITTED, units: "us", interpretation: null }).size, 0);
  assert.equal(
    showsProposal({ draft: SUBMITTED, interpretation: null, prefill: "submitted" }),
    true,
  );
  assert.equal(isPlannable({ draft: SUBMITTED, interpretation: null }), true);
});

test("an empty start shows no proposal until there is something to review", () => {
  assert.equal(
    showsProposal({ draft: DEFAULT_TRIP, interpretation: null, prefill: "empty" }),
    false,
  );
  assert.equal(
    showsProposal({
      draft: { ...DEFAULT_TRIP, origin: WOODRIDGE },
      interpretation: null,
      prefill: "empty",
    }),
    true,
  );
});

const SPRINGFIELD_IL = { label: "Springfield, IL", lat: 39.7817, lon: -89.6501 };
const SPRINGFIELD_MO = { label: "Springfield, MO", lat: 37.209, lon: -93.2923 };

/** "Springfield to Denver, 42000 lb, tomorrow 6 AM": two origins, each with its own clock. */
const AMBIGUOUS = response({
  proposal: {
    ...response().proposal,
    destination: DENVER,
    load_lb: 42_000,
    load_display: { value: 42_000, unit: "lb" },
  },
  origin: {
    text: "Springfield",
    status: "ambiguous",
    candidates: [
      candidate(SPRINGFIELD_IL, { departure_local: "2026-12-04T06:00" }),
      candidate(SPRINGFIELD_MO, {
        departure_local: "2026-12-04T06:00",
        departure_error: "Departure time is outside the forecast window.",
      }),
    ],
  },
  destination: {
    text: "Denver",
    status: "matched",
    candidates: [candidate(DENVER, { timezone: "America/Denver" })],
  },
  from_text: ["origin", "destination", "departure_local", "load_lb"],
  missing: [],
});

test("an ambiguous origin blocks planning until one candidate is chosen", () => {
  const merged = mergeInterpretation({
    draft: SUBMITTED,
    response: AMBIGUOUS,
    defaultDeparture: NEXT_HOUR,
  });
  // The text named the origin, so the draft's old origin is not kept.
  assert.equal(merged.draft.origin, null);
  assert.equal(merged.draft.departureLocal, null);
  assert.equal(candidatesToChoose(merged.interpretation.origin, merged.draft.origin), true);
  assert.deepEqual(Object.keys(fieldIssues(merged)), ["origin"]);
  assert.equal(isPlannable(merged), false);

  const chosen = chooseCandidate({
    ...merged,
    role: "origin",
    index: 0,
    defaultDeparture: NEXT_HOUR,
  });
  assert.deepEqual(chosen.draft.origin, SPRINGFIELD_IL);
  // The chosen origin's own reading of "tomorrow 6 AM".
  assert.equal(chosen.draft.departureLocal, "2026-12-04T06:00");
  assert.equal(selectedCandidate(chosen.interpretation.origin, chosen.draft.origin), 0);
  assert.deepEqual(fieldIssues(chosen), {});
  assert.equal(isPlannable(chosen), true);
  assert.equal(
    promptDerived({ ...chosen, units: "us" }).has("origin"),
    true,
    "the chosen candidate counts as the prompt's",
  );
});

test("a candidate whose Departure time is invalid keeps planning disabled and names it", () => {
  const merged = mergeInterpretation({
    draft: DEFAULT_TRIP,
    response: AMBIGUOUS,
    defaultDeparture: NEXT_HOUR,
  });
  const chosen = chooseCandidate({
    ...merged,
    role: "origin",
    index: 1,
    defaultDeparture: NEXT_HOUR,
  });
  assert.deepEqual(fieldIssues(chosen), {
    departure_local: "Departure time is outside the forecast window.",
  });
  assert.equal(isPlannable(chosen), false);
  // Setting another time clears it.
  const fixed = { ...chosen, draft: { ...chosen.draft, departureLocal: "2026-12-03T09:00" } };
  assert.equal(isPlannable(fixed), true);
});

test("a place chosen another way hides the candidates and plans", () => {
  const merged = mergeInterpretation({
    draft: DEFAULT_TRIP,
    response: AMBIGUOUS,
    defaultDeparture: NEXT_HOUR,
  });
  const draft = { ...merged.draft, origin: WOODRIDGE, departureLocal: "2026-12-03T08:00" };
  assert.equal(candidatesToChoose(merged.interpretation.origin, draft.origin), false);
  assert.equal(isPlannable({ draft, interpretation: merged.interpretation }), true);
});

test("an invalid value is named next to its field until the user changes it", () => {
  const merged = mergeInterpretation({
    draft: SUBMITTED,
    response: response({
      proposal: { ...response().proposal, load_lb: null, hos_driven_h: null },
      from_text: ["load_lb", "hos_driven_h"],
      missing: ["origin", "destination", "departure_local"],
      invalid: [
        { field: "load_lb", message: "Load weight must be at most 45,000 lb." },
        { field: "hos_driven_h", message: "Driven hours must be 0 to 11." },
      ],
    }),
    defaultDeparture: NEXT_HOUR,
  });
  // A required invalid value empties the field; an invalid Trip detail keeps the draft's.
  assert.equal(merged.draft.loadLb, null);
  assert.equal(merged.draft.hosDrivenH, SUBMITTED.hosDrivenH);
  assert.deepEqual(fieldIssues(merged), {
    load_lb: "Load weight must be at most 45,000 lb.",
    hos_driven_h: "Driven hours must be 0 to 11.",
  });
  assert.equal(isPlannable(merged), false);

  const fixed = { ...merged.draft, loadLb: 40_000, hosDrivenH: 2 };
  assert.deepEqual(fieldIssues({ draft: fixed, interpretation: merged.interpretation }), {});
  assert.equal(isPlannable({ draft: fixed, interpretation: merged.interpretation }), true);
});

test("a time the text gives with no origin to read it is named", () => {
  const merged = mergeInterpretation({
    draft: { ...SUBMITTED },
    response: response({
      from_text: ["departure_local"],
      missing: ["origin", "destination", "load_lb"],
    }),
    defaultDeparture: NEXT_HOUR,
  });
  assert.equal(merged.draft.departureLocal, null);
  assert.deepEqual(Object.keys(fieldIssues(merged)), ["departure_local"]);
});
