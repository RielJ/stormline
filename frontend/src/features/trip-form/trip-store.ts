import { useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { IntervalMi, Place, PlanRequest } from "@/shared/api/types";
import { nextHourLocal } from "@/shared/lib/local-time";

/**
 * The committed Trip: the values the planner shows and the URL encodes (`url-sync.ts`).
 * Editing them never plans; only a planning action (`planTrip`, `replanTrip`, `runDemo`,
 * `commitDraft`) turns them into a submitted snapshot. Which Route is hovered or selected
 * lives in the Route focus (`features/routes/use-route-focus.ts`).
 */
export type TripInputs = {
  origin: Place | null;
  destination: Place | null;
  /** Departure time in the origin's local time, "YYYY-MM-DDTHH:mm". */
  departureLocal: string | null;
  /** Pounds; null until the user enters one (there is no default load). */
  loadLb: number | null;
  intervalMi: IntervalMi;
  hos: boolean;
  /** Hours already driven in the current shift (0-11); 0 is a rested driver (ADR-0007). */
  hosDrivenH: number;
  /** Hours driven since the last Break (0-8, at most `hosDrivenH`). */
  hosSinceBreakH: number;
};

/**
 * The immutable snapshot one planning action sent. The Trip plan query keys on it, so a new
 * submission (even of an unchanged Trip) is a new request and never shows the old plan.
 */
export type Submission = {
  /** Unique per planning action. */
  readonly id: number;
  readonly request: PlanRequest;
  /** A Run demo session. Frontend only: it never reaches the plan or weather API. */
  readonly demo: boolean;
};

/** What a new editor draft starts from: the submitted Trip, or nothing but the defaults. */
export type DraftPrefill = "submitted" | "empty";

/** The editor mode a page action asks for; 04a opens the editor in it, then clears it. */
export type RequestedMode = "describe";

/** A Trip that `runDemo` plans: a Demo preset's places, zone and Load weight. */
export type DemoTrip = {
  origin: Place;
  destination: Place;
  /** The origin's IANA time zone: the demo departs at its next full hour. */
  timeZone: string;
  loadLb: number;
};

type TripSession = {
  /** The latest explicit planning action's snapshot; null before any (and after Reset). */
  submitted: Submission | null;
  /** The submission whose Trip plan arrived, or null while none has. */
  plannedId: number | null;
  /**
   * The last successfully planned submission, kept after a newer one replaced it and only
   * until that one plans: the copy an explicit recovery after a failed re-plan restores.
   */
  previous: Submission | null;
  /**
   * The Trip editor's transactional copy, or null while no editor is open. It never touches
   * the committed or submitted Trip until `commitDraft`.
   */
  draft: TripInputs | null;
  requestedMode: RequestedMode | null;
};

export type TripState = TripInputs & TripSession;

type TripActions = {
  /** Set committed Trip inputs (a field edit, a place choice, a preset). Never plans. */
  setTrip: (inputs: Partial<TripInputs>) => void;
  /** Submits the committed Trip as a new snapshot. False (and nothing sent) if it is incomplete. */
  planTrip: () => boolean;
  /**
   * Submits the submitted Trip again as a new snapshot, even when nothing changed, so exactly
   * one new request goes out (Update forecast). Without a submission it plans the committed Trip.
   */
  replanTrip: () => boolean;
  /** Commits a demo Trip departing at the origin's next full hour and submits it once. */
  runDemo: (trip: DemoTrip) => void;
  /** The plan query reports that this submission's Trip plan arrived. */
  markPlanned: (id: number) => void;
  /** Restores the previous successful submission and its Trip plan after a failed re-plan. */
  recoverPrevious: () => boolean;
  /** Opens an editor draft; the page hides the shown Trip plan while it is open. */
  openDraft: (prefill: DraftPrefill) => void;
  setDraft: (inputs: Partial<TripInputs>) => void;
  /** Discards the draft: the submitted Trip and its Trip plan show again, unchanged. */
  cancelDraft: () => void;
  /** Commits the draft as the Trip and submits it. False (draft kept) if it is incomplete. */
  commitDraft: () => boolean;
  /** Clears the Trip, every submission, the draft, and asks for Describe mode (Reset). */
  resetSession: () => void;
  clearRequestedMode: () => void;
};

export const DEFAULT_TRIP: TripInputs = {
  origin: null,
  destination: null,
  departureLocal: null,
  loadLb: null,
  intervalMi: 25,
  hos: true,
  hosDrivenH: 0,
  hosSinceBreakH: 0,
};

const EMPTY_SESSION: TripSession = {
  submitted: null,
  plannedId: null,
  previous: null,
  draft: null,
  requestedMode: null,
};

/** The POST /api/plan body for a Trip, or null while it is incomplete. */
export function planRequestOf(trip: TripInputs): PlanRequest | null {
  const { origin, destination, departureLocal, loadLb } = trip;
  if (!origin || !destination || !departureLocal || loadLb === null) return null;
  return {
    origin,
    destination,
    departure_local: departureLocal,
    load_lb: loadLb,
    interval_mi: trip.intervalMi,
    hos: trip.hos,
    hos_driven_h: trip.hosDrivenH,
    hos_since_break_h: trip.hosSinceBreakH,
  };
}

/** The Trip inputs a request was built from. */
export function tripOfRequest(request: PlanRequest): TripInputs {
  return {
    origin: request.origin,
    destination: request.destination,
    departureLocal: request.departure_local,
    loadLb: request.load_lb,
    intervalMi: request.interval_mi,
    hos: request.hos,
    hosDrivenH: request.hos_driven_h,
    hosSinceBreakH: request.hos_since_break_h,
  };
}

/** Only the Trip inputs of a state (the committed Trip). */
export function committedTrip(s: TripInputs): TripInputs {
  return {
    origin: s.origin,
    destination: s.destination,
    departureLocal: s.departureLocal,
    loadLb: s.loadLb,
    intervalMi: s.intervalMi,
    hos: s.hos,
    hosDrivenH: s.hosDrivenH,
    hosSinceBreakH: s.hosSinceBreakH,
  };
}

let lastSubmissionId = 0;

export const useTripStore = create<TripState & TripActions>()((set, get) => {
  /** A new snapshot of `request`; the planned one it replaces becomes the recovery copy. */
  const submit = ({ request, demo }: { request: PlanRequest; demo: boolean }) => {
    const { submitted, plannedId, previous } = get();
    lastSubmissionId += 1;
    set({
      submitted: { id: lastSubmissionId, request, demo },
      previous: submitted && submitted.id === plannedId ? submitted : previous,
      plannedId: null,
      draft: null,
    });
  };

  return {
    ...DEFAULT_TRIP,
    ...EMPTY_SESSION,
    setTrip: (inputs) => set(inputs),
    planTrip: () => {
      const request = planRequestOf(get());
      if (!request) return false;
      submit({ request, demo: false });
      return true;
    },
    replanTrip: () => {
      const { submitted } = get();
      if (!submitted) return get().planTrip();
      submit({ request: submitted.request, demo: submitted.demo });
      return true;
    },
    runDemo: (trip) => {
      const inputs: TripInputs = {
        ...DEFAULT_TRIP,
        origin: trip.origin,
        destination: trip.destination,
        departureLocal: nextHourLocal(trip.timeZone),
        loadLb: trip.loadLb,
      };
      const request = planRequestOf(inputs);
      if (!request) return;
      set(inputs);
      submit({ request, demo: true });
    },
    markPlanned: (id) => {
      if (get().submitted?.id !== id) return;
      set({ plannedId: id, previous: null });
    },
    recoverPrevious: () => {
      const { previous } = get();
      if (!previous) return false;
      set({
        ...tripOfRequest(previous.request),
        submitted: previous,
        plannedId: previous.id,
        previous: null,
        draft: null,
      });
      return true;
    },
    openDraft: (prefill) => {
      const s = get();
      const base =
        prefill === "empty"
          ? DEFAULT_TRIP
          : s.submitted
            ? tripOfRequest(s.submitted.request)
            : committedTrip(s);
      set({ draft: { ...base } });
    },
    setDraft: (inputs) => {
      const { draft } = get();
      if (draft) set({ draft: { ...draft, ...inputs } });
    },
    cancelDraft: () => set({ draft: null }),
    commitDraft: () => {
      const { draft } = get();
      if (!draft) return false;
      const request = planRequestOf(draft);
      if (!request) return false;
      set(draft);
      submit({ request, demo: false });
      return true;
    },
    resetSession: () => set({ ...DEFAULT_TRIP, ...EMPTY_SESSION, requestedMode: "describe" }),
    clearRequestedMode: () => set({ requestedMode: null }),
  };
});

/** The committed Trip's POST /api/plan body, or null while it is incomplete. */
export function usePlanRequest(): PlanRequest | null {
  const trip = useTripStore(useShallow(committedTrip));
  return useMemo(() => planRequestOf(trip), [trip]);
}

/**
 * Reads the Trip being edited: the open editor draft, or the committed Trip while none is
 * open. The Trip editor's fields read through this, so they always show the draft.
 */
export function useEditedTrip<T>(select: (trip: TripInputs) => T): T {
  return useTripStore((s) => select(s.draft ?? s));
}

/**
 * Writes Trip inputs to the open editor draft. The editor never writes the committed Trip:
 * only a planning action commits the draft (`commitDraft`), and Cancel discards it. Without
 * an open draft it does nothing.
 */
export function editTrip(inputs: Partial<TripInputs>): void {
  useTripStore.getState().setDraft(inputs);
}

/** An editor draft is open: the page hides Routes, result cards, playback and share actions. */
export function useDraftOpen(): boolean {
  return useTripStore((s) => s.draft !== null);
}
