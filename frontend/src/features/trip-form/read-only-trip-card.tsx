import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion, type Transition } from "motion/react";
import { ChevronUp, Pencil, Plus, RotateCcw, Truck } from "lucide-react";

import type { PlanRequest, PlanResponse } from "@/shared/api/types";
import { formatPlannedAt } from "@/shared/lib/local-time";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { useUnitsStore } from "@/shared/units/units-store";
import { UnitsSwitch } from "@/shared/units/units-switch";
import { DemoActions } from "@/features/demo-session/demo-actions";
import { useDemoActive } from "@/features/demo-session/demo-session";
import { usePlanRevealed } from "@/features/reveal/reveal-store";
import { ShareTripButton } from "@/features/share-trip/share-trip-button";
import { openTripEditor } from "@/features/trip-editor/open-trip-editor";
import { useSubmittedPlan } from "@/features/trip-form/plan-status";
import { resetTrip } from "@/features/trip-form/reset-trip";
import { tripCardRows, tripRoute, type TripCardGroup } from "@/features/trip-form/trip-card-rows";

/** How the card and its collapsed pill swap (the Planned layout's morph); instant by default. */
export type TripCardCollapseMotion = {
  /** The shell's size and corner change, through `motion/react` `layoutId`. */
  layout: Transition;
  /** The content's cross-fade as the card and the pill swap. */
  content: Transition;
};

const INSTANT: TripCardCollapseMotion = { layout: { duration: 0 }, content: { duration: 0 } };

type ReadOnlyTripCardProps = {
  /** `desktop`: the floating card, which can collapse to a pill. `phone`: the sheet's Trip part. */
  variant: "desktop" | "phone";
  collapseMotion?: TripCardCollapseMotion;
};

/** What the card shows: the submitted Trip and, once its reveal starts, its Trip plan. */
type Shown = {
  /** The submitted Trip, never an editor draft; null on an empty planner. */
  request: PlanRequest | null;
  /** The Trip plan on screen for it, if any. */
  plan: PlanResponse | undefined;
};

function useShownTrip(): Shown {
  const { submitted, query } = useSubmittedPlan();
  const revealed = usePlanRevealed();
  return {
    request: submitted?.request ?? null,
    plan: revealed && submitted ? query.data : undefined,
  };
}

/** "Planned Thu 9:12 AM CDT" in the viewer's zone, or null before a Trip plan is on screen. */
function plannedLine(plan: PlanResponse | undefined): string | null {
  if (!plan) return null;
  const at = formatPlannedAt(plan.forecast.planned_at, { weekday: true });
  return at ? `Planned ${at}` : null;
}

/** Opens the Trip editor on the submitted Trip, focus on Origin (spec: Edit Trip). */
function editTrip(): void {
  openTripEditor({ prefill: "submitted" });
}

/** Opens a fresh editor on its command bar; Cancel still brings this Trip plan back. */
function planAnotherTrip(): void {
  openTripEditor({ prefill: "empty" });
}

/**
 * The left Trip card of the Planned layout (spec: Left Trip card): the submitted Trip that
 * produced the Trip plan on screen, read-only. The header says when the Trip plan was
 * created and holds the global Units switch and Reset; grouped rows list the Trip; the
 * footer edits, shares or replaces it. A demo session offers only its two exits. On desktop
 * the card collapses to an origin-to-destination pill.
 */
export function ReadOnlyTripCard({ variant, collapseMotion = INSTANT }: ReadOnlyTripCardProps) {
  const shown = useShownTrip();
  const [collapsedState, setCollapsed] = useState(false);
  const canCollapse = variant === "desktop" && shown.request !== null;
  const collapsed = canCollapse && collapsedState;
  // Focus follows the swap: to the pill on collapse, back to the collapse button on expand.
  const toggled = useRef(false);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    section.current?.querySelector<HTMLElement>("[aria-expanded]")?.focus({ preventScroll: true });
  }, [collapsed]);
  const toggle = (next: boolean) => {
    toggled.current = true;
    setCollapsed(next);
  };

  const card = (
    <>
      <CardHeader shown={shown} onCollapse={canCollapse ? () => toggle(true) : null} />
      {shown.request ? <TripRows request={shown.request} plan={shown.plan} /> : <EmptyTrip />}
      <CardFooter hasTrip={shown.request !== null} />
    </>
  );

  if (variant === "phone") {
    return (
      <section aria-label="Trip" className="flex flex-col">
        {card}
      </section>
    );
  }
  // One shell for the card and its pill, so the collapse reads as one object changing shape.
  return (
    <section ref={section} aria-label="Trip" className="pointer-events-auto w-fit">
      <motion.div
        layoutId="planned-trip-card"
        transition={collapseMotion.layout}
        className={cn(
          "floating-card max-w-[calc(100vw-32px)] overflow-hidden",
          collapsed ? "w-fit" : "w-[340px]",
        )}
        // Corners in `style`, so the morph keeps them round while it scales.
        style={{ borderRadius: collapsed ? 22 : 16 }}
      >
        <motion.div
          key={collapsed ? "pill" : "card"}
          layout="position"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={collapseMotion.content}
          className={collapsed ? undefined : "flex flex-col overflow-auto overscroll-contain"}
          // Below the Stormline mark (plan-page.tsx), above the dock.
          style={collapsed ? undefined : { maxHeight: "calc(100dvh - var(--dock-reach) - 88px)" }}
        >
          {collapsed && shown.request ? (
            <TripPill
              request={shown.request}
              planned={plannedLine(shown.plan)}
              onExpand={() => toggle(false)}
            />
          ) : (
            card
          )}
        </motion.div>
      </motion.div>
    </section>
  );
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function CardHeader({ shown, onCollapse }: { shown: Shown; onCollapse: (() => void) | null }) {
  const demo = useDemoActive();
  const queryClient = useQueryClient();
  const planned = plannedLine(shown.plan);
  return (
    <header className="flex items-start gap-2 py-2.5 pr-2 pl-3.5">
      <div className="grid min-w-0 flex-1 gap-0.5 pt-1">
        <h2 className="truncate text-base leading-tight font-bold">
          {shown.request ? tripRoute(shown.request) : "No Trip yet"}
        </h2>
        {planned ? (
          <p className="text-xs leading-tight text-muted-foreground tabular-nums">{planned}</p>
        ) : null}
      </div>
      <UnitsSwitch className="flex-none rounded-xl bg-muted" />
      {/* Reset starts over; a demo leaves only through its own exits. */}
      {shown.request && !demo ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Reset"
          title="Reset"
          className="mt-1 flex-none text-muted-foreground"
          // The editor opens empty after a Reset (the Trip store's `requestedMode`).
          onClick={() => resetTrip({ queryClient })}
        >
          <RotateCcw />
        </Button>
      ) : null}
      {onCollapse ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Collapse the Trip card"
          aria-expanded
          title="Collapse"
          className="mt-1 flex-none text-muted-foreground"
          onClick={onCollapse}
        >
          <ChevronUp />
        </Button>
      ) : null}
    </header>
  );
}

function EmptyTrip() {
  return (
    <p className="border-t px-3.5 py-3 text-sm text-pretty text-muted-foreground">
      The Trip you plan shows here, with when it was planned.
    </p>
  );
}

/** The Trip's read-only rows, in the current Unit system. */
function TripRows({ request, plan }: { request: PlanRequest; plan: PlanResponse | undefined }) {
  const system = useUnitsStore((s) => s.system);
  const groups = tripCardRows({ request, timeZone: plan?.timezone, system });
  return (
    <div className="flex flex-col border-t">
      {groups.map((group) => (
        <RowGroup key={group.id} group={group} />
      ))}
    </div>
  );
}

function RowGroup({ group }: { group: TripCardGroup }) {
  return (
    <dl
      aria-label={group.label}
      className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-3.5 py-2.5 text-sm not-first:border-t"
    >
      {group.rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 text-right font-medium text-pretty tabular-nums">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Edit Trip, Share Trip and Plan another Trip; a demo session shows only its two exits.
 * Share Trip hides itself unless the Trip plan is current, successful and not a demo.
 */
function CardFooter({ hasTrip }: { hasTrip: boolean }) {
  const demo = useDemoActive();
  if (demo) {
    return (
      <footer className="border-t px-3.5 py-2.5">
        <DemoActions />
      </footer>
    );
  }
  return (
    <footer className="flex flex-col gap-2.5 border-t px-3.5 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          // `/` opens the editor too (the editor handles it); the Checkpoint drawer
          // returns focus here when its own launcher is gone.
          aria-keyshortcuts="/"
          onClick={editTrip}
        >
          <Pencil data-icon="inline-start" />
          Edit Trip
        </Button>
        {hasTrip ? (
          <Button type="button" variant="ghost" size="sm" onClick={planAnotherTrip}>
            <Plus data-icon="inline-start" />
            Plan another Trip
          </Button>
        ) : null}
      </div>
      <ShareTripButton />
    </footer>
  );
}

/**
 * The collapsed card: the Trip in a few words. Its tooltip says when the Trip plan was
 * created; pressing it expands the card again.
 */
function TripPill({
  request,
  planned,
  onExpand,
}: {
  request: PlanRequest;
  planned: string | null;
  onExpand: () => void;
}) {
  const route = tripRoute(request);
  const pill = (
    <button
      type="button"
      aria-expanded={false}
      aria-label={`${route}. Expand the Trip card`}
      className={cn(
        "inline-flex h-11 max-w-[calc(100vw-32px)] items-center gap-2.5 rounded-full py-0 pr-4 pl-3.5 text-left text-sm font-semibold transition-[background-color] duration-150 hover:bg-muted",
        FOCUS_RING,
      )}
      onClick={onExpand}
    >
      <Truck aria-hidden className="size-4 flex-none text-primary" />
      <span className="truncate">{route}</span>
    </button>
  );
  if (!planned) return pill;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{pill}</TooltipTrigger>
      <TooltipContent side="right">{planned}</TooltipContent>
    </Tooltip>
  );
}
