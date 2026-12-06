import { useEffect, useRef, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { CommandBar } from "@/features/trip-editor/command-bar";
import {
  primaryActionOf,
  useEditorStore,
  type EditorTarget,
} from "@/features/trip-editor/editor-store";
import { planFromTripEditor } from "@/features/trip-editor/open-trip-editor";
import { fieldIssues, isPlannable } from "@/features/trip-editor/proposal";
import { AiUnavailable, TripFields } from "@/features/trip-editor/trip-fields";
import { useCancelTripEditor } from "@/features/trip-editor/use-cancel-trip-editor";
import { resetTrip } from "@/features/trip-form/reset-trip";
import { useDepartureInRange } from "@/features/trip-form/use-departure-check";
import { useEditedTrip, useTripStore, type TripInputs } from "@/features/trip-form/trip-store";

type Missing = "places" | "departure" | "load";

const STATUS_COPY = {
  places: "Choose an origin and a destination.",
  departure: "Set the Departure time.",
  load: "Enter the Load weight.",
  ready: "Ready to plan.",
} as const satisfies Record<Missing | "ready", string>;

/** What the draft still lacks before it can be planned, in form order. */
function missingOf(trip: TripInputs): Missing | "ready" {
  if (!trip.origin || !trip.destination) return "places";
  if (trip.departureLocal === null) return "departure";
  return trip.loadLb === null ? "load" : "ready";
}

/** The footer's status: what is missing, how many fields the text left to fix, or ready. */
function useStatus(): string {
  const draft = useEditedTrip((t): TripInputs => t);
  const interpretation = useEditorStore((s) => s.interpretation);
  const missing = missingOf(draft);
  if (missing !== "ready") return STATUS_COPY[missing];
  const count = Object.keys(fieldIssues({ draft, interpretation })).length;
  if (count === 0) return STATUS_COPY.ready;
  return `${count} ${count === 1 ? "field needs" : "fields need"} attention.`;
}

/** The label text of each non-place field the editor can highlight. */
const LABEL_OF = { departure: "Departure time", load: "Load weight" } as const;

/** The control for `target` inside `root`, found by its label so the fields stay unaware. */
function controlOf(root: HTMLElement, target: EditorTarget): HTMLElement | null {
  if (target === "plan") return root.querySelector<HTMLElement>("[data-primary-action]");
  if (target === "origin" || target === "destination") {
    return root.querySelector<HTMLElement>(`[data-trip-field="${target}"]`);
  }
  const label = [...root.querySelectorAll("label")].find(
    (l) => l.textContent?.trim() === LABEL_OF[target],
  );
  return label?.htmlFor ? document.getElementById(label.htmlFor) : null;
}

/**
 * After map picking: focus and ring the next incomplete field (or the primary action) until
 * it loses focus. A place field takes focus quietly, without opening its menu.
 */
function useNextFieldHighlight(root: RefObject<HTMLElement | null>): void {
  const target = useEditorStore((s) => s.highlightField);
  const request = useEditorStore((s) => s.highlightRequest);
  useEffect(() => {
    if (target === null || !root.current) return;
    const editor = useEditorStore.getState();
    editor.highlight(null);
    const control = controlOf(root.current, target);
    if (!control) return;
    if (target === "origin" || target === "destination") editor.focus(target);
    else control.focus({ preventScroll: true });
    control.scrollIntoView({ block: "nearest" });
    control.dataset.nextField = "";
    const clear = () => delete control.dataset.nextField;
    control.addEventListener("blur", clear, { once: true });
  }, [root, target, request]);
}

/**
 * The editor's one view: the command bar on top, then every Trip field of the draft, then
 * Reset, the status text, **Cancel** and the primary action. Interpret merges what the text
 * says into the same fields; every field edits the draft; only the primary action plans.
 * Updates from Interpret are read out by a polite live region; focus never moves for them.
 */
export function EditorBody() {
  const cancel = useCancelTripEditor();
  const draft = useEditedTrip((t): TripInputs => t);
  const interpretation = useEditorStore((s) => s.interpretation);
  const announcement = useEditorStore((s) => s.announcement);
  const prefill = useEditorStore((s) => s.prefill);
  const hasSubmission = useTripStore((s) => s.submitted !== null);
  // An out-of-window Departure time (e.g. an old Recent trip) shows its error and blocks Plan.
  const inRange = useDepartureInRange(draft);
  const ready = isPlannable({ draft, interpretation }) && inRange;
  const primary = primaryActionOf({ prefill, hasSubmission });
  const status = useStatus();
  const queryClient = useQueryClient();
  const rootRef = useRef<HTMLDivElement>(null);
  useNextFieldHighlight(rootRef);

  return (
    <div
      ref={rootRef}
      // The field to fill next after map picking wears a ring until it is left.
      className="flex min-h-0 flex-col [&_[data-next-field]]:ring-3 [&_[data-next-field]]:ring-primary/40"
    >
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
        <CommandBar />
        {interpretation?.source === "rules" ? <AiUnavailable /> : null}
        <div
          aria-hidden
          className="flex items-center gap-3 text-[11px] font-medium tracking-wider text-muted-foreground uppercase"
        >
          <span className="h-px flex-1 bg-border" />
          Trip
          <span className="h-px flex-1 bg-border" />
        </div>
        <form
          aria-label="Trip inputs"
          // Enter in a field commits it (or searches places); it never plans.
          onSubmit={(e) => e.preventDefault()}
        >
          <TripFields />
        </form>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => resetTrip({ queryClient })}
        >
          <RotateCcw data-icon="inline-start" />
          Reset
        </Button>
        <p role="status" className="mr-auto min-w-0 text-xs text-muted-foreground">
          {status}
        </p>
        <div className="flex gap-2 max-md:w-full max-md:*:flex-1">
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
          <Button
            type="button"
            data-primary-action=""
            disabled={!ready}
            onClick={() => {
              // Read the latest state: a reply may have landed since this render.
              const { draft: current } = useTripStore.getState();
              const { interpretation: latest } = useEditorStore.getState();
              if (current && isPlannable({ draft: current, interpretation: latest })) {
                planFromTripEditor();
              }
            }}
          >
            {primary}
          </Button>
        </div>
      </div>
    </div>
  );
}
