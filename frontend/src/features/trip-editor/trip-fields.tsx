import { useId, type ReactNode } from "react";
import { ArrowDownUp, ArrowLeftRight, CircleAlert, RotateCw, TextQuote } from "lucide-react";
import { motion } from "motion/react";

import { Button } from "@/shared/ui/button";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { UnitsSwitch } from "@/shared/units/units-switch";
import { useUnitsStore } from "@/shared/units/units-store";
import { DestinationSuggestions } from "@/features/destination-suggestions/destination-suggestions";
import { INTERPRET, motionTransition, stepOf } from "@/features/trip-editor/describe-sequences";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import { PlaceCandidates } from "@/features/trip-editor/place-candidates";
import { PlaceField } from "@/features/trip-editor/place-field";
import { fieldIssues, promptDerived, type TripField } from "@/features/trip-editor/proposal";
import { useInterpret } from "@/features/trip-editor/use-interpret";
import { DepartureTime } from "@/features/trip-form/fields/departure-time";
import { FieldInfo } from "@/features/trip-form/fields/field-info";
import { Hos } from "@/features/trip-form/fields/hos";
import { Interval } from "@/features/trip-form/fields/interval";
import { LoadWeight } from "@/features/trip-form/fields/load-weight";
import {
  editTrip,
  useEditedTrip,
  useTripStore,
  type TripInputs,
} from "@/features/trip-form/trip-store";

type Marks = {
  derived: ReadonlySet<TripField>;
  issues: Partial<Record<TripField, string>>;
};

/** The draft's prompt-derived values and the notes of the fields that need attention. */
function useMarks(): Marks {
  const interpretation = useEditorStore((s) => s.interpretation);
  const units = useUnitsStore((s) => s.system);
  const draft = useEditedTrip((t): TripInputs => t);
  return {
    derived: promptDerived({ draft, units, interpretation }),
    issues: fieldIssues({ draft, interpretation }),
  };
}

/**
 * The highlight a prompt-derived value flashes when a new interpretation gives it; it
 * fades into the static marker. Each interpretation flashes once; none under reduced
 * motion.
 */
function DerivedFlash() {
  const reduced = usePrefersReducedMotion();
  const seq = useEditorStore((s) => s.interpretSeq);
  const flashed = useEditorStore((s) => s.flashedSeq);
  if (reduced || seq <= flashed) return null;
  return (
    <motion.span
      key={seq}
      aria-hidden
      className="pointer-events-none absolute -inset-1.5 rounded-lg bg-primary/15"
      initial={{ opacity: 1 }}
      animate={{ opacity: 0 }}
      transition={motionTransition(stepOf(INTERPRET, "highlight"), { reduced })}
      onAnimationComplete={() => useEditorStore.getState().markFlashed(seq)}
    />
  );
}

/** The static marker on a value the text gave. */
function FromYourText() {
  return (
    <span
      data-from-text=""
      className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary"
    >
      <TextQuote aria-hidden className="size-3" />
      From your text
    </span>
  );
}

/**
 * One Trip field with its "From your text" marker over the label row and the note of what
 * still needs attention under it.
 */
function MarkedField({
  fields,
  marks,
  className,
  children,
}: {
  fields: readonly TripField[];
  marks: Marks;
  className?: string;
  children: ReactNode;
}) {
  const derived = fields.some((f) => marks.derived.has(f));
  const notes = fields.flatMap((f) => {
    const note = marks.issues[f];
    return note === undefined ? [] : [{ field: f, note }];
  });
  return (
    <div
      data-trip-input={fields[0]}
      data-needs-attention={notes.length > 0 || undefined}
      className={cn("relative flex min-w-0 flex-col gap-2", className)}
    >
      {derived ? <DerivedFlash /> : null}
      {derived ? (
        <div className="pointer-events-none absolute top-0 right-0">
          <FromYourText />
        </div>
      ) : null}
      {children}
      {notes.map(({ field, note }) => (
        <p key={field} data-field-issue={field} className="flex gap-1.5 text-xs text-destructive">
          <CircleAlert aria-hidden className="mt-px size-3.5 flex-none" />
          {note}
        </p>
      ))}
    </div>
  );
}

/** Swaps the draft's two places with their typed text. No request, no plan. */
function swapPlaces(): void {
  const draft = useTripStore.getState().draft;
  if (!draft) return;
  editTrip({ origin: draft.destination, destination: draft.origin });
  useEditorStore.getState().swapSearch();
}

/**
 * Origin ⇄ Destination on one row (stacked on a phone), each with the places its text
 * matched, then the freight-hub suggestions while Destination is empty.
 */
function Places({ marks }: { marks: Marks }) {
  const interpretation = useEditorStore((s) => s.interpretation);
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-start">
        <MarkedField fields={["origin"]} marks={marks}>
          <PlaceField field="origin" />
          {interpretation ? <PlaceCandidates role="origin" match={interpretation.origin} /> : null}
        </MarkedField>
        {/* Level with the inputs: under the label row on a desktop, at the right on a phone. */}
        <div className="-my-1 flex justify-end sm:my-0 sm:mt-[22px]">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Swap origin and destination"
            title="Swap origin and destination"
            onClick={swapPlaces}
          >
            <ArrowDownUp className="sm:hidden" />
            <ArrowLeftRight className="max-sm:hidden" />
          </Button>
        </div>
        <MarkedField fields={["destination"]} marks={marks}>
          <PlaceField field="destination" />
          {interpretation ? (
            <PlaceCandidates role="destination" match={interpretation.destination} />
          ) : null}
        </MarkedField>
      </div>
      <DestinationSuggestions
        onChoose={() => useEditorStore.getState().clearSearch("destination")}
      />
    </div>
  );
}

/**
 * **Trip details**: Sampling interval, Units and Hours of Service, always shown with their
 * defaults.
 */
function TripDetails({ marks }: { marks: Marks }) {
  const titleId = useId();
  const system = useUnitsStore((s) => s.system);
  return (
    <section aria-labelledby={titleId} className="rounded-xl bg-muted/60 p-3">
      <h3 id={titleId} className="mb-3 text-[13px] font-semibold">
        Trip details
      </h3>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <MarkedField fields={["interval_mi"]} marks={marks}>
          <Interval />
        </MarkedField>
        <MarkedField fields={["units"]} marks={marks}>
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5">
                <span className="text-sm leading-none font-medium">Units</span>
                <FieldInfo label="Units">
                  <p>How distances, weights and speeds are shown, here and on the map.</p>
                  <p className="text-muted-foreground">Switching never changes the plan itself.</p>
                </FieldInfo>
              </div>
              <p className="text-xs text-muted-foreground">
                {system === "metric" ? "Kilometres, kilograms and km/h" : "Miles, pounds and mph"}
              </p>
            </div>
            <UnitsSwitch look="segmented" />
          </div>
        </MarkedField>
        <MarkedField
          fields={["hos", "hos_driven_h", "hos_since_break_h"]}
          marks={marks}
          className="sm:col-span-2"
        >
          <Hos />
        </MarkedField>
      </div>
    </section>
  );
}

/** The rule provider answered: AI was unavailable, so offer to ask again. */
export function AiUnavailable() {
  const interpret = useInterpret();
  const pending = useEditorStore((s) => s.interpretStatus.kind === "pending");
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
      <p className="mr-auto min-w-0">
        <b>AI unavailable.</b>{" "}
        <span className="text-muted-foreground">
          A simple reader filled in what it could. Check each value.
        </span>
      </p>
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={interpret}>
        <RotateCw data-icon="inline-start" />
        Try Interpret again
      </Button>
    </div>
  );
}

/**
 * Every Trip field of the draft, laid out compactly under the command bar: Origin ⇄
 * Destination, Departure time and Load weight, then Trip details. Values the text gave
 * wear "From your text"; a place with several matches lists them to choose from; each
 * missing or invalid value is named next to its field.
 */
export function TripFields() {
  const marks = useMarks();
  return (
    <div className="flex flex-col gap-4">
      <Places marks={marks} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-start">
        <MarkedField fields={["departure_local"]} marks={marks}>
          <DepartureTime />
        </MarkedField>
        <MarkedField fields={["load_lb"]} marks={marks}>
          <LoadWeight />
        </MarkedField>
      </div>
      <TripDetails marks={marks} />
    </div>
  );
}
