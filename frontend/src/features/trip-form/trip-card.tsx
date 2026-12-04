import { ChevronUp, Info, RotateCcw, Truck } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Button } from "@/shared/ui/button";
import { useMapPickStore } from "@/features/map-pick/map-pick-store";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { StressScenarioBadge } from "@/features/stress-scenario/stress-scenario-badge";
import { formatWallClock } from "@/features/trip-form/departure-window";
import { EDIT_PLACE_EVENT } from "@/features/trip-form/edit-place";
import { resetTrip } from "@/features/trip-form/reset-trip";
import { TripForm } from "@/features/trip-form/trip-form";
import { useTripStore } from "@/features/trip-form/trip-store";
import { RecentTripsButton } from "@/features/trip-history/recent-trips-button";
import { useUnits } from "@/shared/units/units-store";
import { UnitsSwitch } from "@/shared/units/units-switch";

/** True while the user types in a field: `/` is then a character, not a shortcut. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement &&
      !["button", "checkbox", "radio", "range", "submit", "reset"].includes(target.type))
  );
}

/** The place's first part: "Woodridge, IL, USA" → "Woodridge". */
function shortPlace(label: string | undefined): string | null {
  return label?.split(",")[0]?.trim() || null;
}

/**
 * The pill's headline. Before both ends are set it names what is missing instead of
 * "… → …", and the load and time stay hidden until there is a Trip to describe.
 */
function PillRoute({
  from,
  to,
  rest,
}: {
  from: string | null;
  to: string | null;
  rest: ReactNode;
}) {
  if (!from && !to) {
    return <b className="text-base leading-none font-bold text-foreground">Plan a trip</b>;
  }
  return (
    <>
      <b className="text-base leading-none font-bold text-foreground">
        {from ?? <span className="font-medium text-muted-foreground">Origin?</span>}
        {" → "}
        {to ?? <span className="font-medium text-muted-foreground">Destination?</span>}
      </b>
      {from && to ? rest : null}
    </>
  );
}

/** "Woodridge → Denver · 25,000 lb · Thu, Dec 10, 6:00 AM" (v6 `pillText`). */
function useTripSummary() {
  const origin = useTripStore((s) => s.origin?.label);
  const destination = useTripStore((s) => s.destination?.label);
  const loadLb = useTripStore((s) => s.loadLb);
  const units = useUnits();
  const departureLocal = useTripStore((s) => s.departureLocal);
  const scenario = useTripStore((s) => s.scenario);
  return {
    from: shortPlace(origin),
    to: shortPlace(destination),
    load: loadLb === null ? null : units.weight(loadLb),
    departs: departureLocal ? formatWallClock(departureLocal) : null,
    spoken: `Trip: ${origin ?? "no origin"} to ${destination ?? "no destination"}, ${loadLb === null ? "no load weight" : units.weight(loadLb)}${departureLocal ? `, departs ${formatWallClock(departureLocal)}` : ""}${scenario === "stress" ? ", Stress scenario on" : ""}`,
  };
}

type TripCardProps = {
  stressScenario: boolean;
  /** Below the form: the routing error and the planning state. */
  status?: ReactNode;
};

/**
 * The floating Trip card (v6 trip pill + `.v2-form`): a pill naming the Trip, and the
 * Trip form under it, open at rest. The pill or the collapse button closes it; the pill or
 * `/` opens it again (not while typing, nor during a playback).
 */
export function TripCard({ stressScenario, status }: TripCardProps) {
  const [open, setOpen] = useState(true);
  // With an origin or destination still missing the card stays open: there is nothing to
  // fold it down to. "Choose on map" still folds it while picking.
  const collapsible = useTripStore((s) => s.origin !== null && s.destination !== null);
  const picking = useMapPickStore((s) => s.field !== null);
  const shown = open || (!collapsible && !picking);
  const formId = useId();
  const pillRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLElement>(null);
  const summary = useTripSummary();

  // v6 `openForm`: focus the first control of the form when opened by the user.
  const openForm = () => {
    setOpen(true);
    requestAnimationFrame(() =>
      formRef.current?.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true }),
    );
  };
  // v6 `closeForm`: focus inside the form moves to the pill.
  const closeForm = () => {
    if (!useTripStore.getState().origin || !useTripStore.getState().destination) return;
    const hadFocus = formRef.current?.contains(document.activeElement) ?? false;
    setOpen(false);
    if (hadFocus) pillRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (usePlaybackStore.getState().phase !== "idle") return;
      if (document.querySelector("[role=dialog][aria-modal=true]")) return;
      if (e.key === "/" && !isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        openForm();
      }
    };
    // A plan error's "Change origin" opens the card; editPlace then opens the picker.
    const onEditPlace = () => setOpen(true);
    // "Choose on map" collapses the card to its pill; when picking ends it comes back with
    // focus on the field that was being set.
    const unsubscribe = useMapPickStore.subscribe((now, before) => {
      if (now.field && !before.field) setOpen(false);
      if (!now.field && before.field) {
        setOpen(true);
        const field = before.field;
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>(`[data-trip-field="${field}"]`)
            ?.focus({ preventScroll: true }),
        );
      }
    });
    document.addEventListener("keydown", onKey);
    document.addEventListener(EDIT_PLACE_EVENT, onEditPlace);
    return () => {
      unsubscribe();
      document.removeEventListener("keydown", onKey);
      document.removeEventListener(EDIT_PLACE_EVENT, onEditPlace);
    };
  }, []);

  return (
    // The pill row can be wider than the card; the column's empty corner beside the card
    // must not swallow map hovers and clicks, so only the children take pointer events.
    <div className="pointer-events-none flex flex-col gap-2 *:pointer-events-auto">
      <div className="flex items-center gap-2">
        <button
          ref={pillRef}
          type="button"
          aria-expanded={shown}
          aria-controls={formId}
          aria-keyshortcuts="/"
          aria-disabled={!collapsible || undefined}
          aria-label={
            collapsible
              ? `${summary.spoken}. ${shown ? "Collapse" : "Expand"} trip card`
              : summary.spoken
          }
          className="floating-card inline-flex h-11 max-w-[min(560px,calc(100vw-32px))] items-center gap-2.5 py-0 pr-2 pl-3.5 transition-[border-color,transform] duration-150 hover:border-slate-400 active:scale-[0.96] aria-disabled:pointer-events-none aria-expanded:border-primary motion-reduce:active:scale-100"
          onClick={() => (shown ? closeForm() : openForm())}
        >
          <Truck aria-hidden className="size-4 flex-none text-primary" />
          <span className="flex min-w-0 items-baseline gap-2 truncate font-medium text-muted-foreground tabular-nums">
            <PillRoute
              from={summary.from}
              to={summary.to}
              rest={
                <>
                  {summary.load ? <span>· {summary.load}</span> : null}
                  {summary.departs ? <span>· {summary.departs}</span> : null}
                </>
              }
            />
          </span>
          <kbd
            aria-hidden
            hidden={!collapsible}
            className="inline-grid h-5 min-w-5 place-items-center rounded-[5px] border bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground"
          >
            /
          </kbd>
        </button>
        <UnitsSwitch className="floating-card" />
        {stressScenario ? <StressScenarioBadge /> : null}
      </div>
      <section
        ref={formRef}
        id={formId}
        aria-label="Trip"
        hidden={!shown}
        className="floating-card w-[400px] max-w-[calc(100vw-32px)] overflow-auto overscroll-contain"
        style={{ maxHeight: "calc(100dvh - var(--dock-reach) - 100px)" }}
        onKeyDown={(e) => {
          // Esc closes the card, unless a list inside it (a typeahead) takes it first.
          if (e.key !== "Escape" || e.defaultPrevented) return;
          if (formRef.current?.querySelector("[aria-expanded=true][role=combobox]")) return;
          e.stopPropagation();
          closeForm();
        }}
      >
        <TripFormBody status={status} onCollapse={collapsible ? closeForm : undefined} />
      </section>
    </div>
  );
}

/** The form with its heading and foot, shared by the Trip card and the phone sheet. */
export function TripFormBody({
  status,
  onCollapse,
}: {
  status?: ReactNode;
  onCollapse?: () => void;
}) {
  const complete = useTripStore((s) => s.origin !== null && s.destination !== null);
  const reset = () => {
    resetTrip();
    // The trip is empty now, so the next step is the origin.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[data-trip-field="origin"]')
        ?.focus({ preventScroll: true }),
    );
  };
  return (
    <>
      <div className="flex items-center gap-1 pt-2.5 pr-2 pl-4">
        <h2 className="mr-auto text-[17px] font-bold">Trip</h2>
        {complete ? <RecentTripsButton /> : null}
        {complete ? (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={reset}>
            <RotateCcw aria-hidden />
            Reset
          </Button>
        ) : null}
        {onCollapse ? (
          <Button variant="ghost" size="icon" aria-label="Collapse trip card" onClick={onCollapse}>
            <ChevronUp />
          </Button>
        ) : null}
      </div>
      <div className="flex flex-col gap-3.5 px-4 pt-2.5 pb-3.5">
        <TripForm />
        {status}
      </div>
      <p className="m-0 flex items-center gap-1.5 border-t px-4 py-2.5 text-xs text-muted-foreground">
        <Info aria-hidden className="size-[13px] flex-none" />
        Changes re-plan right away. The page link keeps this trip.
      </p>
    </>
  );
}

/** The pill's Trip summary for the phone sheet's peek. */
export function TripSummaryLine() {
  const summary = useTripSummary();
  return (
    <p
      aria-label={summary.spoken}
      className="flex min-w-0 items-baseline gap-2 truncate text-sm text-muted-foreground tabular-nums"
    >
      <Truck aria-hidden className="size-4 flex-none self-center text-primary" />
      <PillRoute
        from={summary.from}
        to={summary.to}
        rest={summary.load ? <span>· {summary.load}</span> : null}
      />
    </p>
  );
}
