import { useQueryClient, type QueryClient } from "@tanstack/react-query";

import { ApiRequestError, apiPost } from "@/shared/api/client";
import { nextHourLocal } from "@/shared/lib/local-time";
import { useUnitsStore } from "@/shared/units/units-store";
import { timeZoneQuery } from "@/features/geocoding/use-origin-time-zone";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import {
  chooseCandidate,
  interpretRequestOf,
  mergeInterpretation,
  proposalAnnouncement,
  type Interpretation,
  type PlaceRole,
} from "@/features/trip-editor/proposal";
import { useTripStore } from "@/features/trip-form/trip-store";

/** Trip details: a prompt-derived or invalid one opens the collapsed section. */
const DETAIL_FIELDS = new Set(["interval_mi", "hos", "hos_driven_h", "hos_since_break_h", "units"]);

/** The zone's next full hour, read at merge time (the page clock, as in Map mode). */
const defaultDeparture = (timeZone: string) => nextHourLocal(timeZone);

/** The one request in flight; a new Interpret replaces it. */
let inflight: AbortController | null = null;

/** The message under the command bar for a failed interpretation. */
function failureMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    // A 429's message carries its retry time ("Try again in 42 seconds.").
    if (error.status === 429) return error.message;
    if (error.status >= 500) {
      return "Interpretation is unavailable right now. Try again, or set the Trip in Map mode.";
    }
    return error.message;
  }
  return "Could not reach the server. Check the connection and try again.";
}

function settle(interpretation: Interpretation): void {
  const draft = useTripStore.getState().draft;
  if (!draft) return;
  const editor = useEditorStore.getState();
  editor.setInterpretation(interpretation, proposalAnnouncement({ draft, interpretation }));
  const detail = [...interpretation.fromText, ...interpretation.invalid.map((i) => i.field)];
  if (detail.some((field) => DETAIL_FIELDS.has(field))) editor.setDetailsOpen(true);
}

/**
 * Sends the command bar's text to POST /api/trip/interpret once and merges the reply into
 * the draft. Only Enter and **Interpret** call it, never a pause. A second call replaces
 * the first; a reply that arrives after its editor closed is dropped. Coordinates come from
 * the geocoding service on the backend; the browser sends only the text, the time, the
 * global units and the draft's Trip details.
 */
export async function interpretPrompt({
  queryClient,
}: {
  queryClient: QueryClient;
}): Promise<void> {
  const editor = useEditorStore.getState();
  const draft = useTripStore.getState().draft;
  const text = editor.prompt.trim();
  if (!editor.open || !draft || text === "") return;

  inflight?.abort();
  const controller = new AbortController();
  inflight = controller;
  const session = editor.session;
  editor.setInterpretStatus({ kind: "pending" });

  const body = interpretRequestOf({
    text,
    now: new Date(),
    units: useUnitsStore.getState().system,
    draft,
  });
  try {
    const response = await apiPost("/api/trip/interpret", body, controller.signal);
    const current = useTripStore.getState().draft;
    if (controller.signal.aborted || useEditorStore.getState().session !== session || !current) {
      return;
    }
    const merged = mergeInterpretation({ draft: current, response, defaultDeparture });
    useTripStore.getState().setDraft(merged.draft);
    if (merged.interpretation.fromText.includes("units")) {
      useUnitsStore.getState().setSystem(merged.interpretation.units);
    }
    // The timezone lookups Map mode's Departure time makes are already answered.
    for (const match of [response.origin, response.destination]) {
      for (const c of match.candidates) {
        queryClient.setQueryData(timeZoneQuery(c).queryKey, c.timezone);
      }
    }
    settle(merged.interpretation);
  } catch (error) {
    if (controller.signal.aborted || useEditorStore.getState().session !== session) return;
    useEditorStore
      .getState()
      .setInterpretStatus({ kind: "failed", message: failureMessage(error) });
  } finally {
    if (inflight === controller) inflight = null;
  }
}

/** Interpret, bound to the page's query client. */
export function useInterpret(): () => void {
  const queryClient = useQueryClient();
  return () => void interpretPrompt({ queryClient });
}

/** Chooses one candidate of an ambiguous place; it fills the draft and never plans. */
export function chooseProposalCandidate({ role, index }: { role: PlaceRole; index: number }): void {
  const trip = useTripStore.getState();
  const editor = useEditorStore.getState();
  if (!trip.draft || !editor.interpretation) return;
  const chosen = chooseCandidate({
    draft: trip.draft,
    interpretation: editor.interpretation,
    role,
    index,
    defaultDeparture,
  });
  trip.setDraft(chosen.draft);
  editor.setInterpretation(
    chosen.interpretation,
    proposalAnnouncement({ draft: chosen.draft, interpretation: chosen.interpretation }),
  );
}

/** Drops a request still in flight (the editor closed). */
export function abortInterpret(): void {
  inflight?.abort();
  inflight = null;
}
