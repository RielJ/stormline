import { create } from "zustand";

import type { DraftPrefill } from "@/features/trip-form/trip-store";
import type { Interpretation } from "@/features/trip-editor/proposal";

/** A place field of the Trip editor. */
export type PlaceField = "origin" | "destination";

/** What takes focus when the editor opens: the command bar or a place field. */
export type OpeningFocus = "prompt" | PlaceField;

/** The command bar's limit, the same as the API's. */
export const MAX_PROMPT_LENGTH = 500;

/** The last POST /api/trip/interpret: none running, one running, or why it failed. */
export type InterpretStatus =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "failed"; message: string };

/** Server minimum for GET /api/geocode/suggest. */
export const MIN_SEARCH_LENGTH = 3;

/** One place field's search: what is typed, and what was last searched. */
export type FieldSearch = {
  /** Text the user typed; null shows the chosen place's label. Typing never searches. */
  text: string | null;
  /**
   * The normalized text last sent with Enter or Search places, or null before any. The
   * results are the geocoding query cached under it (`usePlaceSuggestions`).
   */
  query: string | null;
};

const NO_SEARCH: FieldSearch = { text: null, query: null };

/** Lower case, trimmed, single spaces: the same search always hits the same cache entry. */
export function normalizeSearch(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The query Enter or Search places would send for `text`, or null below 3 characters. */
export function searchQueryOf(text: string): string | null {
  const query = normalizeSearch(text);
  return query.length >= MIN_SEARCH_LENGTH ? query : null;
}

/** The two place fields' searches after Swap: each search follows its text to the other field. */
export function swappedSearch(
  search: Record<PlaceField, FieldSearch>,
): Record<PlaceField, FieldSearch> {
  return { origin: search.destination, destination: search.origin };
}

/**
 * The primary action's name. A Trip opened from its submission is re-planned (spec: Edit
 * Trip); anything else (an empty start, a Trip never submitted) is planned.
 */
export function primaryActionOf({
  prefill,
  hasSubmission,
}: {
  prefill: DraftPrefill;
  hasSubmission: boolean;
}): "Plan Trip" | "Re-plan Trip" {
  return prefill === "submitted" && hasSubmission ? "Re-plan Trip" : "Plan Trip";
}

/** A field the editor can draw attention to; "plan" is the primary action once all are set. */
export type EditorTarget = PlaceField | "departure" | "load" | "plan";

/** The first field the draft still lacks, in form order, or "plan" when nothing is missing. */
export function nextIncompleteField(trip: {
  origin: unknown;
  destination: unknown;
  departureLocal: string | null;
  loadLb: number | null;
}): EditorTarget {
  if (!trip.origin) return "origin";
  if (!trip.destination) return "destination";
  if (trip.departureLocal === null) return "departure";
  return trip.loadLb === null ? "load" : "plan";
}

/**
 * A short note under a place field, e.g. when the reverse lookup of a map pin failed. It
 * shows only while the field still holds the place at `lat`, `lon`.
 */
export type PlaceNote = { field: PlaceField; lat: number; lon: number; message: string };

/**
 * Editor-only state. The Trip inputs being edited live in the Trip store's draft
 * (`trip-form/trip-store.ts`); this holds how the editor shows them.
 */
type EditorState = {
  open: boolean;
  /** Each opening's number: a reply that arrives after its editor closed is dropped. */
  session: number;
  /** What the editor was opened with: it names the primary action. */
  prefill: DraftPrefill;
  /** The control that opened the editor; it gets focus back on close, so close keeps it. */
  launcher: HTMLElement | null;
  /** The place field to focus; `focusRequest` changes each time it is asked for. */
  focusField: PlaceField | null;
  focusRequest: number;
  search: Record<PlaceField, FieldSearch>;
  /** The place field whose menu is open; Escape closes it before it cancels the editor. */
  menuField: PlaceField | null;
  /** The shared link's fields that need attention, in form order; empty for none. */
  urlIssues: readonly string[];
  /**
   * The field to highlight after map picking (the next incomplete one); `highlightRequest`
   * changes each time it is asked for.
   */
  highlightField: EditorTarget | null;
  highlightRequest: number;
  placeNote: PlaceNote | null;
  /** The command bar's text. */
  prompt: string;
  /** The command bar takes focus once (on an empty opening, or when asked). */
  promptFocus: boolean;
  /** The command bar interprets its text once (the landing's description); it clears this. */
  interpretRequested: boolean;
  interpretStatus: InterpretStatus;
  /** The last interpretation merged into the draft, or null before any. */
  interpretation: Interpretation | null;
  /** What the polite live region last said about the proposal. */
  announcement: string;
  /**
   * Counts interpretations in this session. Prompt-derived values flash while it is ahead
   * of `flashedSeq` (spec: Editor motion), then settle into their static marker.
   */
  interpretSeq: number;
  flashedSeq: number;
};

type EditorActions = {
  show: (opening: {
    prefill: DraftPrefill;
    launcher: HTMLElement | null;
    focus: OpeningFocus;
    urlIssues: readonly string[];
  }) => void;
  close: () => void;
  focus: (field: PlaceField) => void;
  setSearchText: (field: PlaceField, text: string | null) => void;
  /** Sends the field's text as a search. False (nothing sent) below 3 characters. */
  submitSearch: (field: PlaceField) => boolean;
  /** Forget a field's typed text and results, e.g. once a place is chosen. */
  clearSearch: (field: PlaceField) => void;
  swapSearch: () => void;
  setMenuField: (field: PlaceField | null) => void;
  /** Focus and highlight `target` (editor-body draws it); null once it has. */
  highlight: (target: EditorTarget | null) => void;
  setPlaceNote: (note: PlaceNote | null) => void;
  setPrompt: (prompt: string) => void;
  /** Ask the command bar to take focus; `promptFocused` clears it. */
  focusPrompt: () => void;
  promptFocused: () => void;
  /** Put `text` in the command bar and ask it to interpret it once; `interpretStarted` clears it. */
  requestInterpret: (text: string) => void;
  interpretStarted: () => void;
  setInterpretStatus: (status: InterpretStatus) => void;
  setInterpretation: (interpretation: Interpretation, announcement: string) => void;
  /** The flash for interpretation `seq` has played. */
  markFlashed: (seq: number) => void;
};

const CLOSED: EditorState = {
  open: false,
  session: 0,
  prefill: "empty",
  launcher: null,
  focusField: null,
  focusRequest: 0,
  search: { origin: NO_SEARCH, destination: NO_SEARCH },
  menuField: null,
  urlIssues: [],
  highlightField: null,
  highlightRequest: 0,
  placeNote: null,
  prompt: "",
  promptFocus: false,
  interpretRequested: false,
  interpretStatus: { kind: "idle" },
  interpretation: null,
  announcement: "",
  interpretSeq: 0,
  flashedSeq: 0,
};

export const useEditorStore = create<EditorState & EditorActions>()((set, get) => ({
  ...CLOSED,
  show: ({ prefill, launcher, focus, urlIssues }) =>
    set({
      ...CLOSED,
      open: true,
      session: get().session + 1,
      prefill,
      launcher,
      focusField: focus === "prompt" ? null : focus,
      promptFocus: focus === "prompt",
      focusRequest: get().focusRequest + 1,
      highlightRequest: get().highlightRequest,
      urlIssues,
    }),
  // The launcher stays: focus goes back to it once the editor has closed.
  close: () =>
    set({
      ...CLOSED,
      session: get().session,
      launcher: get().launcher,
      focusRequest: get().focusRequest,
      highlightRequest: get().highlightRequest,
    }),
  focus: (field) => set({ focusField: field, focusRequest: get().focusRequest + 1 }),
  setSearchText: (field, text) => {
    const { search } = get();
    set({ search: { ...search, [field]: { ...search[field], text } } });
  },
  submitSearch: (field) => {
    const { search } = get();
    const query = searchQueryOf(search[field].text ?? "");
    if (query === null) return false;
    set({ search: { ...search, [field]: { ...search[field], query } } });
    return true;
  },
  clearSearch: (field) => set({ search: { ...get().search, [field]: NO_SEARCH } }),
  swapSearch: () => set({ search: swappedSearch(get().search) }),
  setMenuField: (menuField) => set({ menuField }),
  highlight: (target) =>
    set({ highlightField: target, highlightRequest: get().highlightRequest + 1 }),
  setPlaceNote: (placeNote) => set({ placeNote }),
  setPrompt: (prompt) => set({ prompt: prompt.slice(0, MAX_PROMPT_LENGTH) }),
  focusPrompt: () => set({ promptFocus: true }),
  promptFocused: () => set({ promptFocus: false }),
  requestInterpret: (text) =>
    set({ prompt: text.slice(0, MAX_PROMPT_LENGTH), interpretRequested: text.trim() !== "" }),
  interpretStarted: () => set({ interpretRequested: false }),
  setInterpretStatus: (interpretStatus) => set({ interpretStatus }),
  setInterpretation: (interpretation, announcement) =>
    set({
      interpretation,
      announcement,
      interpretStatus: { kind: "idle" },
      interpretSeq: get().interpretSeq + 1,
    }),
  markFlashed: (seq) => set({ flashedSeq: Math.max(get().flashedSeq, seq) }),
}));
