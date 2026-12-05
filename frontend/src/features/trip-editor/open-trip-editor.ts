import {
  defaultModeOf,
  useEditorStore,
  type EditorMode,
} from "@/features/trip-editor/editor-store";
import { abortInterpret } from "@/features/trip-editor/use-interpret";
import { usePickStore } from "@/features/map-pick/pick-store";
import { isDemoActive } from "@/features/demo-session/demo-session";
import type { PlaceField } from "@/features/trip-form/edit-place";
import { samePlanRequest } from "@/features/trip-form/shareable-trip";
import {
  planRequestOf,
  useTripStore,
  type DraftPrefill,
  type TripInputs,
} from "@/features/trip-form/trip-store";

export type OpenTripEditor = {
  /**
   * "submitted": every submitted value (or the committed Trip before any submission), with
   * Re-plan Trip as the primary action. "empty": the defaults and an empty Load weight;
   * the global units stay as they are.
   */
  prefill: DraftPrefill;
  /**
   * The mode to open in. By default an empty start opens Describe (its command bar) and a
   * submitted Trip opens Map mode.
   */
  mode?: EditorMode;
  /** The place field to focus, e.g. from a plan error's Change origin. */
  focus?: PlaceField;
  /** Values laid over the prefill, e.g. the valid part of an incomplete shared link. */
  draft?: Partial<TripInputs>;
  /** The shared link's fields that need attention; the editor names them in an alert. */
  urlIssues?: readonly string[];
};

/** The control that has focus now: the editor's launcher, which gets focus back on close. */
function focusedControl(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/**
 * Opens the Trip editor on a new draft of the Trip. Nothing it edits reaches
 * the committed Trip until a planning action; Cancel restores the Trip and Trip plan from
 * before it opened. Opening it again while it is open (Reset) starts a new draft and keeps
 * the first launcher. A demo session is read-only, so it does nothing then.
 */
export function openTripEditor({
  prefill,
  mode = defaultModeOf(prefill),
  focus,
  draft,
  urlIssues = [],
}: OpenTripEditor): void {
  if (isDemoActive()) return;
  const editor = useEditorStore.getState();
  const trip = useTripStore.getState();
  const launcher = editor.open ? editor.launcher : focusedControl();
  abortInterpret();
  trip.openDraft(prefill);
  if (draft) trip.setDraft(draft);
  editor.show({ prefill, mode, launcher, focusField: focus ?? "origin", urlIssues });
}

/** Cancel: drops the draft, so the Trip and its Trip plan show again unchanged. */
export function cancelTripEditor(): void {
  abortInterpret();
  usePickStore.getState().stop();
  useTripStore.getState().cancelDraft();
  useEditorStore.getState().close();
}

/**
 * Plan Trip commits the draft as the Trip and submits it (`commitDraft`). Re-plan Trip of
 * an unchanged draft resubmits the submitted Trip (`replanTrip`); a changed one is
 * committed and submitted. The editor closes as planning starts. False (editor still open,
 * nothing sent) while the draft is incomplete.
 */
export function planFromTripEditor(): boolean {
  const trip = useTripStore.getState();
  const request = trip.draft ? planRequestOf(trip.draft) : null;
  if (!request) return false;
  const { prefill } = useEditorStore.getState();
  if (
    prefill === "submitted" &&
    trip.submitted &&
    samePlanRequest(request, trip.submitted.request)
  ) {
    trip.cancelDraft();
    trip.replanTrip();
  } else if (!trip.commitDraft()) {
    return false;
  }
  abortInterpret();
  useEditorStore.getState().close();
  return true;
}
