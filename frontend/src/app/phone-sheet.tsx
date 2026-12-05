import { animate, motion, useMotionValue, type MotionValue, type Transition } from "motion/react";
import {
  memo,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import type { PlanResponse } from "@/shared/api/types";
import { DOCK, SHEET_SNAPS, sheetHeights, SHEET_TOP_CLEAR } from "@/shared/layout/layout-metrics";
import type { SheetHeights, SheetSnap } from "@/shared/layout/layout-metrics";
import { sheetSnapTarget } from "@/shared/layout/sheet-snap";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { EASES } from "@/shared/motion/easing";
import type { Sequence, SequenceStep } from "@/shared/motion/sequence";
import { useUnits } from "@/shared/units/units-store";
import { CheckpointDetail } from "@/features/checkpoints/checkpoint-card";
import { closeCheckpointCard, useCheckpointView } from "@/features/checkpoints/select-checkpoint";
import { DemoBanner } from "@/features/demo-session/demo-banner";
import { ForecastPill } from "@/features/forecast-source/forecast-pill";
import { RouteDecisionSlot } from "@/features/recommendation/route-decision-slot";
import { leadingRouteLabel } from "@/features/recommendation/route-label";
import { routeReason } from "@/features/recommendation/route-reason";
import { useSurfacesShown } from "@/features/reveal/reveal-store";
import { formatDuration, routeLabel } from "@/features/routes/route-format";
import { PlannedTripCard } from "@/features/trip-form/planned-trip-card";

/** A drag shorter than this is a tap, not a drag. */
const DRAG_SLOP_PX = 6;
/** Release velocity looks back this far over the pointer's samples. */
const VELOCITY_WINDOW_MS = 100;

/**
 * The sheet's motion (spec: Phone results sheet). It rises to peek with the surfaces, a
 * release or a height button snaps it, and a playback or the editor slides it away. Under
 * reduced motion it jumps, and its content fades in after a snap.
 */
export const SHEET_MOTION = [
  { target: "sheet-enter", at: 0, duration: 400, ease: "drawer" },
  { target: "sheet-snap", at: 0, duration: 300, ease: "drawer" },
  { target: "sheet-out", at: 0, duration: 200, ease: "inOut" },
  { target: "sheet-content", at: 0, duration: 0, ease: "out", reduced: { duration: 150 } },
] as const satisfies Sequence;
/** The bounce a flick's snap may end on; a slow release or a height button never bounces. */
const FLICK_BOUNCE = 0.1;

type SheetStep = (typeof SHEET_MOTION)[number]["target"];

/** The last release of a drag: counted, so one that lands on the same height still moves. */
type Release = { count: number; flick: boolean };

/** A step as a `motion/react` tween (seconds); under reduced motion its variant or a jump. */
function tween(target: SheetStep, reduced: boolean): Transition {
  const step: SequenceStep | undefined = SHEET_MOTION.find((s) => s.target === target);
  if (!step) return { duration: 0 };
  const timing = reduced ? step.reduced : step;
  if (!timing) return { duration: 0 };
  return {
    type: "tween",
    delay: (timing.at ?? 0) / 1000,
    duration: timing.duration / 1000,
    ease: EASES[timing.ease ?? step.ease].bezier,
  };
}

const SNAP_NAMES: Record<SheetSnap, string> = { peek: "Peek", half: "Half", full: "Full" };

/** What sits under the sheet: no dock, the compact one-lane dock, or the dock with every lane. */
export type SheetDock = "none" | "compact" | "full";

/** The sheet's bottom edge: above the dock it sits on, and above the home indicator. */
function sheetBottom(dock: SheetDock): string {
  const size = dock === "compact" ? DOCK.phoneCompact : DOCK.phone;
  const reach = dock === "none" ? 0 : size.height + size.gap;
  return `calc(${reach}px + env(safe-area-inset-bottom, 0px))`;
}

type PhoneSheetProps = {
  plan: PlanResponse | undefined;
  waiting: boolean;
  /** Show the Route part (false after a failure). */
  showRight: boolean;
  /** Hidden (slid away and inert) during a playback or behind the Trip editor. */
  hidden: boolean;
  dock: SheetDock;
  snap: SheetSnap;
  onSnap: (snap: SheetSnap) => void;
};

/** The pointer's drag on the handle: where it started and its recent samples. */
type Drag = {
  pointerId: number;
  startY: number;
  startHeight: number;
  moved: boolean;
  samples: { y: number; t: number }[];
};

/**
 * The phone layout's results (spec: Phone layout): one sheet over the map, above the dock,
 * that drags between peek, half and full, with a button for each height. Peek shows the
 * leading Route label, its reason and total time. The Route and Trip tabs hold the Route
 * decision card and the read-only Trip card. An open Checkpoint replaces the content with
 * its detail and **Back to Route**. The sheet is a fixed box as tall as full, slid down by
 * `transform` to the height shown and clipped at the dock's top.
 */
export function PhoneSheet({
  plan,
  waiting,
  showRight,
  hidden,
  dock,
  snap,
  onSnap,
}: PhoneSheetProps) {
  const shown = useSurfacesShown();
  const clipRef = useRef<HTMLDivElement>(null);
  const full = useHeight(clipRef);
  const heights = sheetHeights(full);
  const drag = useRef<Drag | null>(null);
  const reduced = usePrefersReducedMotion();
  const sectionRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // How far the sheet is slid down, in px: `full - height` when shown, `full` when away.
  const y = useMotionValue(0);
  const [release, setRelease] = useState<Release>({ count: 0, flick: false });

  const settled = heights[snap];
  const out = hidden || !shown;
  useSheetMotion({ y, sectionRef, contentRef, full, settled, snap, out, release, reduced });

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    // Caught mid-snap, it stays where the finger found it.
    y.stop();
    drag.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight: clamp(full - y.get(), heights.peek, heights.full),
      moved: false,
      samples: [{ y: e.clientY, t: e.timeStamp }],
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dy) < DRAG_SLOP_PX) return;
    d.moved = true;
    d.samples = [
      ...d.samples.filter((s) => e.timeStamp - s.t <= VELOCITY_WINDOW_MS),
      {
        y: e.clientY,
        t: e.timeStamp,
      },
    ];
    // The sheet follows the finger exactly, held between peek and full.
    y.set(full - clamp(d.startHeight - dy, heights.peek, heights.full));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved || d.pointerId !== e.pointerId) return;
    const position = clamp(d.startHeight - (e.clientY - d.startY), heights.peek, heights.full);
    const target = sheetSnapTarget(position, releaseVelocity(d.samples, e), heights);
    onSnap(target.snap);
    setRelease((r) => ({ count: r.count + 1, flick: target.flick }));
  };
  const onPointerCancel = () => {
    const moved = drag.current?.moved ?? false;
    drag.current = null;
    if (!moved) return;
    // Back to the height it had.
    setRelease((r) => ({ count: r.count + 1, flick: false }));
  };

  return (
    <div
      ref={clipRef}
      className="pointer-events-none absolute inset-x-0 z-20 overflow-hidden"
      style={{
        top: `calc(env(safe-area-inset-top, 0px) + ${SHEET_TOP_CLEAR}px)`,
        bottom: sheetBottom(dock),
      }}
    >
      <motion.section
        ref={sectionRef}
        aria-label="Trip results"
        data-testid="phone-sheet"
        data-snap={snap}
        hidden={!shown}
        inert={out}
        className="floating-card pointer-events-auto absolute inset-x-2 top-0 flex h-full flex-col overflow-hidden rounded-b-none"
        // `transform` only: the box keeps its size and slides.
        style={{ y }}
      >
        <div
          data-testid="sheet-handle"
          className="flex-none cursor-grab touch-none select-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          <SheetHandle snap={snap} heights={heights} onSnap={onSnap} />
          <PeekSummary plan={plan} />
        </div>
        <div
          ref={contentRef}
          className="min-h-0 flex-1 overflow-auto overscroll-contain"
          // The part slid below the dock stays reachable by scrolling.
          style={{ paddingBottom: full - settled }}
        >
          <SheetBody plan={plan} waiting={waiting} showRight={showRight} />
        </div>
      </motion.section>
    </div>
  );
}

type SheetMotionArgs = {
  y: MotionValue<number>;
  sectionRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  full: number;
  settled: number;
  snap: SheetSnap;
  out: boolean;
  release: Release;
  reduced: boolean;
};

/**
 * Moves the sheet to where it belongs: up with the surfaces, to a new height after a release
 * or a height button, away for a playback or the editor. A resize jumps. Once away, it turns
 * `visibility: hidden`, so nothing in it is drawn or reachable.
 */
function useSheetMotion({
  y,
  sectionRef,
  contentRef,
  full,
  settled,
  snap,
  out,
  release,
  reduced,
}: SheetMotionArgs) {
  const last = useRef<{ snap: SheetSnap; out: boolean; release: Release; full: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = { snap, out, release, full };
    const section = sectionRef.current;
    const target = out ? full : full - settled;
    const hide = () => {
      if (section) section.style.visibility = "hidden";
    };
    if (section && !out) section.style.visibility = "";

    const moved = prev !== null && prev.full > 0;
    const entering = moved && prev.out !== out;
    const released = moved && prev.release.count !== release.count;
    const snapped = moved && !entering && (prev.snap !== snap || released);
    if (!entering && !snapped) {
      // First layout, or a resize: no motion.
      y.jump(target);
      if (out) hide();
      return;
    }

    let transition: Transition;
    if (entering) transition = tween(out ? "sheet-out" : "sheet-enter", reduced);
    // Only a flick may end on a bounce; height buttons and slow releases never do.
    else if (released && release.flick && !reduced)
      transition = { type: "spring", duration: 0.3, bounce: FLICK_BOUNCE };
    else transition = tween("sheet-snap", reduced);

    // A step with no duration jumps now. motion would apply it on the next frame, where it
    // could overwrite the jump of a resize that landed first (the dock grows with the sheet).
    const instant = !transition.delay && transition.duration === 0;
    if (instant) y.jump(target);
    const controls = instant ? null : animate(y, target, transition);
    if (out) {
      if (controls) void controls.then(hide);
      else hide();
    }
    // Reduced motion: the sheet jumps, and its content fades in at the new height.
    const content = contentRef.current;
    const fade =
      snapped && reduced && content
        ? animate(content, { opacity: [0, 1] }, tween("sheet-content", true))
        : null;
    return () => {
      controls?.stop();
      fade?.complete();
    };
  }, [y, sectionRef, contentRef, full, settled, snap, out, release, reduced]);
}

/** The grip and a button for each height (the handle's keyboard and switch alternative). */
function SheetHandle({
  snap,
  heights,
  onSnap,
}: {
  snap: SheetSnap;
  heights: SheetHeights;
  onSnap: (snap: SheetSnap) => void;
}) {
  return (
    <div className="relative flex h-9 items-center justify-end px-2">
      <span
        aria-hidden
        className="absolute top-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-slate-300"
      />
      <div role="group" aria-label="Sheet height" className="flex gap-0.5">
        {SHEET_SNAPS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={s === snap}
            // Squeezed heights (a short window) make two snaps the same: still pressable.
            data-height={heights[s]}
            className="h-7 rounded-md px-2 text-[11px] font-semibold text-muted-foreground hover:bg-muted aria-pressed:bg-muted aria-pressed:text-foreground"
            onClick={() => onSnap(s)}
          >
            {SNAP_NAMES[s]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Peek: the leading Route label, its reason and its total time. */
function PeekSummary({ plan }: { plan: PlanResponse | undefined }) {
  const units = useUnits();
  if (!plan) {
    return (
      <p data-testid="sheet-peek" className="px-4 pb-3 text-sm font-semibold">
        No trip yet
      </p>
    );
  }
  const label = leadingRouteLabel(plan);
  const reason = routeReason({ plan, routeId: label.route.id, system: units.system });
  return (
    <div data-testid="sheet-peek" className="flex flex-col gap-0.5 px-4 pb-3">
      <p className="flex items-baseline justify-between gap-3">
        <b className="truncate text-[15px] font-bold">
          {routeLabel(label.index)} · {label.text}
        </b>
        <span className="flex-none text-sm font-semibold tabular-nums">
          {formatDuration(label.route.total_time_s)}
          <span className="sr-only"> total</span>
        </span>
      </p>
      <p className="line-clamp-2 text-xs text-pretty text-muted-foreground">{reason}</p>
    </div>
  );
}

const TABS = ["route", "trip"] as const;
type SheetTab = (typeof TABS)[number];
const TAB_NAMES: Record<SheetTab, string> = { route: "Route", trip: "Trip" };

type SheetBodyProps = { plan: PlanResponse | undefined; waiting: boolean; showRight: boolean };

/**
 * The sheet's content, kept out of the drag's renders: the open Checkpoint's detail, or the
 * demo banner, the Route and Trip tabs and the forecast source pill.
 */
const SheetBody = memo(function SheetBody({ plan, waiting, showRight }: SheetBodyProps) {
  const open = useCheckpointView((s) => s.open !== null);
  const [tab, setTab] = useState<SheetTab>("route");
  const shownTab: SheetTab = showRight ? tab : "trip";
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<SheetTab, HTMLButtonElement | null>>>({});

  if (open && plan) {
    const back = () => {
      const opener = closeCheckpointCard();
      (opener?.isConnected ? opener : tabRefs.current.route)?.focus({ preventScroll: true });
    };
    return (
      <div className="px-2 pb-3">
        <CheckpointDetail plan={plan} variant="phone" onBack={back} />
      </div>
    );
  }

  const tabs: readonly SheetTab[] = showRight ? TABS : ["trip"];
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(shownTab);
    const next =
      e.key === "ArrowRight"
        ? tabs[(at + 1) % tabs.length]
        : e.key === "ArrowLeft"
          ? tabs[(at - 1 + tabs.length) % tabs.length]
          : e.key === "Home"
            ? tabs[0]
            : e.key === "End"
              ? tabs[tabs.length - 1]
              : undefined;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      <DemoBanner />
      <div
        role="tablist"
        aria-label="Results"
        className="grid grid-flow-col gap-1 rounded-lg bg-muted p-1"
        onKeyDown={onKeyDown}
      >
        {tabs.map((t) => (
          <button
            key={t}
            ref={(el) => {
              tabRefs.current[t] = el;
            }}
            type="button"
            role="tab"
            id={`${baseId}-${t}-tab`}
            aria-controls={`${baseId}-${t}-panel`}
            aria-selected={t === shownTab}
            tabIndex={t === shownTab ? 0 : -1}
            className="h-8 rounded-md text-sm font-semibold text-muted-foreground aria-selected:bg-card aria-selected:text-foreground aria-selected:shadow-sm"
            onClick={() => setTab(t)}
          >
            {TAB_NAMES[t]}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div
          key={t}
          role="tabpanel"
          id={`${baseId}-${t}-panel`}
          aria-labelledby={`${baseId}-${t}-tab`}
          hidden={t !== shownTab}
          className={cn(t === "trip" && "-mx-4")}
        >
          {t === "route" ? (
            <RouteDecisionSlot plan={plan} waiting={waiting} variant="phone" />
          ) : (
            <PlannedTripCard variant="phone" />
          )}
        </div>
      ))}
      {plan ? <ForecastPill key={plan.plan_id} forecast={plan.forecast} variant="phone" /> : null}
    </div>
  );
});

/** The release velocity in px per ms, positive when the sheet grows (the finger moves up). */
function releaseVelocity(samples: Drag["samples"], e: ReactPointerEvent): number {
  const recent = samples.filter((s) => e.timeStamp - s.t <= VELOCITY_WINDOW_MS);
  const first = recent[0];
  if (!first) return 0;
  const dt = e.timeStamp - first.t;
  return dt > 0 ? (first.y - e.clientY) / dt : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** An element's height in px, kept current as it resizes (a rotation, the dock changing). */
function useHeight(ref: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // It reports the first size as soon as it observes.
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return height;
}
