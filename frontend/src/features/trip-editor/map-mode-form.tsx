import { useEffect, useId, useRef, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, RotateCcw } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { UnitsSwitch } from "@/shared/units/units-switch";
import {
  useEditorStore,
  primaryActionOf,
  type EditorTarget,
} from "@/features/trip-editor/editor-store";
import { planFromTripEditor } from "@/features/trip-editor/open-trip-editor";
import { useCancelTripEditor } from "@/features/trip-editor/use-cancel-trip-editor";
import { Hos } from "@/features/trip-form/fields/hos";
import { Interval } from "@/features/trip-form/fields/interval";
import { resetTrip } from "@/features/trip-form/reset-trip";
import { TripForm } from "@/features/trip-form/trip-form";
import { useDepartureInRange } from "@/features/trip-form/use-departure-check";
import { planRequestOf, useEditedTrip, useTripStore } from "@/features/trip-form/trip-store";

type Missing = "places" | "departure" | "load";

const STATUS_COPY = {
  places: "Choose an origin and a destination.",
  departure: "Set the Departure time.",
  load: "Enter the Load weight.",
  ready: "Ready to plan.",
} as const satisfies Record<Missing | "ready", string>;

/** What the draft still lacks before it can be planned, in form order. */
function missingOf(trip: {
  origin: unknown;
  destination: unknown;
  departureLocal: string | null;
  loadLb: number | null;
}): Missing | "ready" {
  if (!trip.origin || !trip.destination) return "places";
  if (trip.departureLocal === null) return "departure";
  return trip.loadLb === null ? "load" : "ready";
}

/** The label text of each non-place field the editor can highlight. */
const LABEL_OF = { departure: "Departure time", load: "Load weight" } as const;

/** The control for `target` inside `form`, found by its label so the fields stay unaware. */
function controlOf(form: HTMLFormElement, target: EditorTarget): HTMLElement | null {
  if (target === "plan") return form.querySelector<HTMLElement>("[data-primary-action]");
  if (target === "origin" || target === "destination") {
    return form.querySelector<HTMLElement>(`[data-trip-field="${target}"]`);
  }
  const label = [...form.querySelectorAll("label")].find(
    (l) => l.textContent?.trim() === LABEL_OF[target],
  );
  return label?.htmlFor ? document.getElementById(label.htmlFor) : null;
}

/**
 * After map picking: focus and ring the next incomplete field (or the primary action) until
 * it loses focus. A place field takes focus quietly, without opening its menu.
 */
function useNextFieldHighlight(form: RefObject<HTMLFormElement | null>): void {
  const target = useEditorStore((s) => s.highlightField);
  const request = useEditorStore((s) => s.highlightRequest);
  useEffect(() => {
    if (target === null || !form.current) return;
    const editor = useEditorStore.getState();
    editor.highlight(null);
    const control = controlOf(form.current, target);
    if (!control) return;
    if (target === "origin" || target === "destination") editor.focus(target);
    else control.focus({ preventScroll: true });
    control.scrollIntoView({ block: "nearest" });
    control.dataset.nextField = "";
    const clear = () => delete control.dataset.nextField;
    control.addEventListener("blur", clear, { once: true });
  }, [form, target, request]);
}

/**
 * Map mode: the full Trip card. Places, Departure time and Load weight, a collapsed **Trip
 * details** section, then Reset, the status text, **Cancel** and the primary action. Every
 * field edits the editor draft; only the primary action plans.
 */
export function MapModeForm() {
  const cancel = useCancelTripEditor();
  const complete = useEditedTrip((t) => planRequestOf(t) !== null);
  // An out-of-window Departure time (e.g. an old Recent trip) shows its error and blocks Plan.
  const origin = useEditedTrip((t) => t.origin);
  const departureLocal = useEditedTrip((t) => t.departureLocal);
  const inRange = useDepartureInRange({ origin, departureLocal });
  const ready = complete && inRange;
  const status = useEditedTrip(missingOf);
  const prefill = useEditorStore((s) => s.prefill);
  const hasSubmission = useTripStore((s) => s.submitted !== null);
  const primary = primaryActionOf({ prefill, hasSubmission });
  const queryClient = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  useNextFieldHighlight(formRef);

  return (
    <form
      ref={formRef}
      aria-label="Trip inputs"
      // The field to fill next after map picking wears a ring until it is left.
      className="flex min-h-0 flex-col [&_[data-next-field]]:ring-3 [&_[data-next-field]]:ring-primary/40"
      // Enter in a field commits it (or searches places); it never plans.
      onSubmit={(e) => e.preventDefault()}
    >
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
        <TripForm />
        <TripDetails />
      </div>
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
          {STATUS_COPY[status]}
        </p>
        <div className="flex gap-2 max-md:w-full max-md:*:flex-1">
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
          <Button
            type="button"
            data-primary-action=""
            disabled={!ready}
            onClick={() => planFromTripEditor()}
          >
            {primary}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** The collapsed **Trip details**: Sampling interval, Hours of Service and Units. */
function TripDetails() {
  const open = useEditorStore((s) => s.detailsOpen);
  const setOpen = useEditorStore((s) => s.setDetailsOpen);
  const regionId = useId();
  return (
    <section className="flex flex-col gap-3 rounded-lg border">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={regionId}
          onClick={() => setOpen(!open)}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted"
        >
          Trip details
          <ChevronDown
            aria-hidden
            className={cn(
              "size-4 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </button>
      </h3>
      <div
        id={regionId}
        role="region"
        aria-label="Trip details"
        hidden={!open}
        className="flex flex-col gap-4 px-3 pb-3"
      >
        <Interval />
        <Hos />
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium">Units</span>
          <UnitsSwitch className="rounded-xl bg-muted" />
        </div>
      </div>
    </section>
  );
}
