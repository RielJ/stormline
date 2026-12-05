import { useId, type ReactNode } from "react";
import { ChevronDown, CircleAlert, RotateCw, TextQuote } from "lucide-react";
import { motion } from "motion/react";

import { Button } from "@/shared/ui/button";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { UnitsSwitch } from "@/shared/units/units-switch";
import { useUnitsStore } from "@/shared/units/units-store";
import {
  FIELD_RISE_PX,
  INTERPRET,
  fieldDelayMs,
  motionTransition,
  stepOf,
} from "@/features/trip-editor/describe-sequences";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import { PlaceCandidates } from "@/features/trip-editor/place-candidates";
import { PlaceField } from "@/features/trip-editor/place-field";
import { fieldIssues, promptDerived, type TripField } from "@/features/trip-editor/proposal";
import { useInterpret } from "@/features/trip-editor/use-interpret";
import { DepartureTime } from "@/features/trip-form/fields/departure-time";
import { Hos } from "@/features/trip-form/fields/hos";
import { Interval } from "@/features/trip-form/fields/interval";
import { LoadWeight } from "@/features/trip-form/fields/load-weight";
import { useEditedTrip, type TripInputs } from "@/features/trip-form/trip-store";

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
 * The `index`th proposal row's entrance: a fade with a small rise, 40 ms after the row above
 * it (spec: Editor motion). Under reduced motion every row fades at once.
 */
function useFieldFade(index: number) {
  const reduced = usePrefersReducedMotion();
  const fade = motionTransition(stepOf(INTERPRET, "field"), { reduced });
  return {
    initial: { opacity: 0, y: reduced ? 0 : FIELD_RISE_PX },
    animate: { opacity: 1, y: 0 },
    transition: { ...fade, delay: fieldDelayMs(index, reduced) / 1000 },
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
 * One proposal field: 04a's field component, its "From your text" marker over the label
 * row, and the note of what still needs attention under it.
 */
function ProposalField({
  fields,
  index,
  marks,
  children,
}: {
  fields: readonly TripField[];
  /** Its place from the top, for the fade-in stagger. */
  index: number;
  marks: Marks;
  children: ReactNode;
}) {
  const derived = fields.some((f) => marks.derived.has(f));
  const notes = fields.flatMap((f) => {
    const note = marks.issues[f];
    return note === undefined ? [] : [{ field: f, note }];
  });
  return (
    <motion.div
      data-proposal-field={fields[0]}
      data-needs-attention={notes.length > 0 || undefined}
      className="relative flex flex-col gap-2"
      {...useFieldFade(index)}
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
    </motion.div>
  );
}

const DETAIL_FIELDS = ["interval_mi", "hos", "hos_driven_h", "hos_since_break_h", "units"] as const;

/** The collapsed **Trip details**: Sampling interval, Hours of Service and Units. */
function ProposalDetails({ marks, index }: { marks: Marks; index: number }) {
  const open = useEditorStore((s) => s.detailsOpen);
  const setOpen = useEditorStore((s) => s.setDetailsOpen);
  const regionId = useId();
  const derived = DETAIL_FIELDS.some((f) => marks.derived.has(f));
  const attention = DETAIL_FIELDS.some((f) => marks.issues[f] !== undefined);
  return (
    <ProposalSection index={index}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={regionId}
          onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted"
        >
          <span className="mr-auto">Trip details</span>
          {!open && attention ? (
            <span className="text-xs font-normal text-destructive">Needs attention</span>
          ) : null}
          {!open && derived ? <FromYourText /> : null}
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
        <ProposalField fields={["interval_mi"]} index={0} marks={marks}>
          <Interval />
        </ProposalField>
        <ProposalField
          fields={["hos", "hos_driven_h", "hos_since_break_h"]}
          index={1}
          marks={marks}
        >
          <Hos />
        </ProposalField>
        <ProposalField fields={["units"]} index={2} marks={marks}>
          <div className="flex items-center justify-between gap-3 pr-28">
            <span className="text-sm font-medium">Units</span>
            <UnitsSwitch className="rounded-xl bg-muted" />
          </div>
        </ProposalField>
      </div>
    </ProposalSection>
  );
}

/** The bordered **Trip details** box, fading in at its place in the stagger. */
function ProposalSection({ index, children }: { index: number; children: ReactNode }) {
  return (
    <motion.section className="flex flex-col gap-3 rounded-lg border" {...useFieldFade(index)}>
      {children}
    </motion.section>
  );
}

/** The rule provider answered: AI was unavailable, so offer to ask again. */
function AiUnavailable() {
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
 * The proposal: every Trip field of the draft, reusing 04a's field components. Values the
 * text gave wear "From your text"; a place with several matches lists them to choose from;
 * each missing or invalid value is named next to its field. Origin-local wall clock for
 * the Departure time; Destination suggestions are left to Map mode.
 */
export function ProposalCard() {
  const marks = useMarks();
  const interpretation = useEditorStore((s) => s.interpretation);
  const reduced = usePrefersReducedMotion();
  const ai = interpretation?.source === "rules";
  // The rule note, when there is one, is the first row of the stagger.
  const first = ai ? 1 : 0;
  return (
    <motion.section
      aria-label="Trip proposal"
      className="-mx-1.5 flex flex-col gap-4 overflow-hidden px-1.5 pt-1.5"
      // It opens under the command bar; a later Interpret keeps it and changes only values.
      initial={reduced ? false : { height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1, transitionEnd: { overflow: "visible" } }}
      transition={motionTransition(stepOf(INTERPRET, "proposal"), { reduced })}
    >
      {ai ? (
        <ProposalRow index={0}>
          <AiUnavailable />
        </ProposalRow>
      ) : null}
      <ProposalField fields={["origin"]} index={first} marks={marks}>
        <PlaceField field="origin" />
        {interpretation ? <PlaceCandidates role="origin" match={interpretation.origin} /> : null}
      </ProposalField>
      <ProposalField fields={["destination"]} index={first + 1} marks={marks}>
        <PlaceField field="destination" />
        {interpretation ? (
          <PlaceCandidates role="destination" match={interpretation.destination} />
        ) : null}
      </ProposalField>
      <ProposalField fields={["departure_local"]} index={first + 2} marks={marks}>
        <DepartureTime />
      </ProposalField>
      <ProposalField fields={["load_lb"]} index={first + 3} marks={marks}>
        <LoadWeight />
      </ProposalField>
      <ProposalDetails index={first + 4} marks={marks} />
    </motion.section>
  );
}

/** A row of the proposal that fades in at its place in the stagger. */
function ProposalRow({ index, children }: { index: number; children: ReactNode }) {
  return <motion.div {...useFieldFade(index)}>{children}</motion.div>;
}
