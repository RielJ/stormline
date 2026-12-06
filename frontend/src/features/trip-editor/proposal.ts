import type {
  InterpretRequest,
  InterpretResponse,
  InvalidField,
  Place,
  PlaceCandidate,
  PlaceMatch,
} from "@/shared/api/types";
import type { UnitSystem } from "@/shared/units/format";
import type { DraftPrefill, TripInputs } from "@/features/trip-form/trip-store";
import { planRequestOf } from "@/features/trip-form/trip-store";

/** A Trip field as the interpretation names it (`from_text`, `missing`, `invalid`). */
export type TripField = InterpretResponse["from_text"][number];

/** Origin or destination. */
export type PlaceRole = "origin" | "destination";

/**
 * What the editor keeps of the last interpretation: the response's place matches and
 * notes, and the draft as the merge left it. A value still equal to `merged` is the
 * prompt's; once the user changes it, its `data-from-text` mark and its note go.
 */
export type Interpretation = {
  readonly source: InterpretResponse["source"];
  readonly origin: PlaceMatch;
  readonly destination: PlaceMatch;
  readonly fromText: readonly TripField[];
  readonly missing: readonly TripField[];
  readonly invalid: readonly InvalidField[];
  /** The units the text asked for, or the request's units. */
  readonly units: UnitSystem;
  /** The draft right after the merge and after each candidate choice. */
  readonly merged: TripInputs;
};

/** The zone's next full hour as an origin-local wall clock (`nextHourLocal`). */
export type DefaultDeparture = (timeZone: string) => string;

type InputField = Exclude<TripField, "units">;

/** The Trip input each interpreted field fills. */
const INPUT_OF = {
  origin: "origin",
  destination: "destination",
  departure_local: "departureLocal",
  load_lb: "loadLb",
  interval_mi: "intervalMi",
  hos: "hos",
  hos_driven_h: "hosDrivenH",
  hos_since_break_h: "hosSinceBreakH",
} as const satisfies Record<InputField, keyof TripInputs>;

/** The note next to a required field the text does not give, while the draft has none. */
const MISSING_COPY = {
  origin: "Your text names no origin.",
  destination: "Your text names no destination.",
  departure_local: "Your text gives no Departure time.",
  load_lb: "Your text gives no Load weight.",
} as const satisfies Partial<Record<TripField, string>>;

const UNPLACED_DEPARTURE = "Set the Departure time: your text's time needs an origin to read it.";

function isMissingCopyField(field: TripField): field is keyof typeof MISSING_COPY {
  return field in MISSING_COPY;
}

const ROLES = ["origin", "destination"] as const satisfies readonly PlaceRole[];

/** The POST /api/trip/interpret body: the text, the time, the global units and the draft's Trip details. */
export function interpretRequestOf({
  text,
  now,
  units,
  draft,
}: {
  text: string;
  now: Date;
  units: UnitSystem;
  draft: TripInputs;
}): InterpretRequest {
  return {
    text,
    now: now.toISOString(),
    units,
    advanced: {
      interval_mi: draft.intervalMi,
      hos: draft.hos,
      hos_driven_h: draft.hosDrivenH,
      hos_since_break_h: draft.hosSinceBreakH,
    },
  };
}

function samePlace(a: Place | null, b: Place | null): boolean {
  if (a === null || b === null) return a === b;
  return a.label === b.label && a.lat === b.lat && a.lon === b.lon;
}

function placeOf(candidate: PlaceCandidate): Place {
  return { label: candidate.label, lat: candidate.lat, lon: candidate.lon };
}

function sameInput(field: InputField, a: TripInputs, b: TripInputs): boolean {
  switch (field) {
    case "origin":
    case "destination":
      return samePlace(a[field], b[field]);
    default: {
      const key = INPUT_OF[field];
      return a[key] === b[key];
    }
  }
}

/** The candidate the draft's place is, or -1 (none chosen, or another place). */
export function selectedCandidate(match: PlaceMatch, place: Place | null): number {
  return place === null ? -1 : match.candidates.findIndex((c) => samePlace(placeOf(c), place));
}

/**
 * The candidates to choose from: an ambiguous match, while the draft holds none of them or
 * one of them. A place set another way (search, map, Recent trips) hides the list.
 */
export function candidatesToChoose(match: PlaceMatch, place: Place | null): boolean {
  return match.status === "ambiguous" && (place === null || selectedCandidate(match, place) >= 0);
}

/**
 * Merges an interpretation into the draft. Only the fields the text mentions change:
 *
 * - A named place becomes its single match, or empty while it is ambiguous, not found or
 *   unavailable (it waits for a choice). An unnamed place keeps the draft's.
 * - A mentioned Departure time or Load weight becomes the proposal's value, or empty when it
 *   is invalid or unresolved. Mentioned Trip details take the proposal's value when it has
 *   one; an invalid one keeps the draft's and is named.
 * - A new origin with no Departure time departs at its next full hour, as when it is chosen by hand.
 */
export function mergeInterpretation({
  draft,
  response,
  defaultDeparture,
}: {
  draft: TripInputs;
  response: InterpretResponse;
  defaultDeparture: DefaultDeparture;
}): { draft: TripInputs; interpretation: Interpretation } {
  const { proposal } = response;
  const mentioned = new Set<TripField>(response.from_text);
  const next: TripInputs = { ...draft };

  for (const role of ROLES) {
    if (response[role].status !== "missing") next[role] = proposal[role];
  }
  if (mentioned.has("departure_local")) next.departureLocal = proposal.departure_local;
  if (mentioned.has("load_lb")) next.loadLb = proposal.load_lb;
  if (mentioned.has("interval_mi") && proposal.interval_mi !== null) {
    next.intervalMi = proposal.interval_mi;
  }
  if (mentioned.has("hos") && proposal.hos !== null) next.hos = proposal.hos;
  if (mentioned.has("hos_driven_h") && proposal.hos_driven_h !== null) {
    next.hosDrivenH = proposal.hos_driven_h;
  }
  if (mentioned.has("hos_since_break_h") && proposal.hos_since_break_h !== null) {
    next.hosSinceBreakH = proposal.hos_since_break_h;
  }

  const origin = response.origin.candidates[0];
  if (
    response.origin.status === "matched" &&
    origin !== undefined &&
    !mentioned.has("departure_local") &&
    next.departureLocal === null
  ) {
    next.departureLocal = defaultDeparture(origin.timezone);
  }

  return {
    draft: next,
    interpretation: {
      source: response.source,
      origin: response.origin,
      destination: response.destination,
      fromText: response.from_text,
      missing: response.missing,
      invalid: response.invalid,
      units: proposal.units,
      merged: next,
    },
  };
}

/**
 * Chooses one candidate of an ambiguous place. An origin brings its own Departure time
 * when the text gave one (relative wording reads differently in each zone), else its next
 * full hour if the draft has none. The choice counts as the prompt's.
 */
export function chooseCandidate({
  draft,
  interpretation,
  role,
  index,
  defaultDeparture,
}: {
  draft: TripInputs;
  interpretation: Interpretation;
  role: PlaceRole;
  index: number;
  defaultDeparture: DefaultDeparture;
}): { draft: TripInputs; interpretation: Interpretation } {
  const candidate = interpretation[role].candidates[index];
  if (candidate === undefined) return { draft, interpretation };
  const patch: Partial<TripInputs> = { [role]: placeOf(candidate) };
  if (role === "origin") {
    if (interpretation.fromText.includes("departure_local")) {
      patch.departureLocal = candidate.departure_local;
    } else if (draft.departureLocal === null) {
      patch.departureLocal = defaultDeparture(candidate.timezone);
    }
  }
  return {
    draft: { ...draft, ...patch },
    interpretation: { ...interpretation, merged: { ...interpretation.merged, ...patch } },
  };
}

/** The prompt-derived values the draft still holds; each field marks them with `data-from-text`. */
export function promptDerived({
  draft,
  units,
  interpretation,
}: {
  draft: TripInputs;
  units: UnitSystem;
  interpretation: Interpretation | null;
}): ReadonlySet<TripField> {
  const derived = new Set<TripField>();
  if (!interpretation) return derived;
  for (const field of interpretation.fromText) {
    if (field === "units") {
      if (units === interpretation.units) derived.add(field);
      continue;
    }
    const value = draft[INPUT_OF[field]];
    if (value !== null && sameInput(field, draft, interpretation.merged)) derived.add(field);
  }
  return derived;
}

/**
 * Each field that needs attention before planning, with its note: an invalid value the
 * user has not changed yet, an ambiguous place with nothing chosen, the chosen origin's
 * Departure time error, and a required field the text did not give and the draft lacks.
 */
export function fieldIssues({
  draft,
  interpretation,
}: {
  draft: TripInputs;
  interpretation: Interpretation | null;
}): Partial<Record<TripField, string>> {
  const issues: Partial<Record<TripField, string>> = {};
  if (!interpretation) return issues;
  const add = (field: TripField, message: string) => {
    issues[field] ??= message;
  };
  const unchanged = (field: InputField) => sameInput(field, draft, interpretation.merged);

  for (const role of ROLES) {
    const match = interpretation[role];
    if (match.status === "ambiguous" && draft[role] === null) {
      add(role, `Choose the ${role}: ${match.candidates.length} places match "${match.text}".`);
    }
  }
  for (const { field, message } of interpretation.invalid) {
    if (field !== "units" && unchanged(field)) add(field, message);
  }
  const origin =
    interpretation.origin.candidates[selectedCandidate(interpretation.origin, draft.origin)];
  if (origin?.departure_error && unchanged("departure_local")) {
    add("departure_local", origin.departure_error);
  }
  // A time the text gave that no origin zone could place, e.g. "in 2 hours" with no origin.
  const waitsForOrigin = interpretation.origin.status === "ambiguous" && draft.origin === null;
  if (
    interpretation.fromText.includes("departure_local") &&
    draft.departureLocal === null &&
    !waitsForOrigin
  ) {
    add("departure_local", UNPLACED_DEPARTURE);
  }
  for (const field of interpretation.missing) {
    if (isMissingCopyField(field) && draft[INPUT_OF[field]] === null) {
      add(field, MISSING_COPY[field]);
    }
  }
  return issues;
}

/**
 * **Plan this Trip** is enabled: both places have one coordinate, every required field is
 * set, and nothing the interpretation named is still unresolved.
 */
export function isPlannable({
  draft,
  interpretation,
}: {
  draft: TripInputs;
  interpretation: Interpretation | null;
}): boolean {
  if (planRequestOf(draft) === null) return false;
  return Object.keys(fieldIssues({ draft, interpretation })).length === 0;
}

/**
 * Describe mode shows the proposal card once there is something to review: an
 * interpretation, a submitted Trip (Edit Trip, then Describe), or a draft with any Trip
 * value (a Recent trip, a shared link, Map mode edits). An empty start shows only the
 * command bar.
 */
export function showsProposal({
  draft,
  interpretation,
  prefill,
}: {
  draft: TripInputs;
  interpretation: Interpretation | null;
  prefill: DraftPrefill;
}): boolean {
  if (interpretation !== null || prefill === "submitted") return true;
  return (
    draft.origin !== null ||
    draft.destination !== null ||
    draft.departureLocal !== null ||
    draft.loadLb !== null
  );
}

/** What the polite live region says once a proposal arrives or changes. */
export function proposalAnnouncement({
  draft,
  interpretation,
}: {
  draft: TripInputs;
  interpretation: Interpretation;
}): string {
  const count = Object.keys(fieldIssues({ draft, interpretation })).length;
  const ai = interpretation.source === "rules" ? " AI was unavailable." : "";
  const state =
    count === 0
      ? "Ready to plan."
      : `${count} ${count === 1 ? "field needs" : "fields need"} attention.`;
  return `Trip proposal updated.${ai} ${state}`;
}
