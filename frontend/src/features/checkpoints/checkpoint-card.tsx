import { ArrowLeft, ChevronLeft, ChevronRight, Clock, X } from "lucide-react";
import type { Map as MaplibreMap } from "maplibre-gl";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useEffect, useRef, type KeyboardEvent, type Ref } from "react";
import { useMap } from "react-map-gl/maplibre";
import { useStore } from "zustand";

import type { Checkpoint, PlanResponse, PlanRoute, RiskLevel } from "@/shared/api/types";
import { useIsPhone } from "@/shared/layout/use-is-phone";
import { AnchoredCard } from "@/shared/map/anchored-card";
import { useMapCamera } from "@/shared/map/map-camera";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cssEase } from "@/shared/motion/easing";
import { Button } from "@/shared/ui/button";
import { useUnits } from "@/shared/units/units-store";
import { formatEta } from "@/features/checkpoints/format-eta";
import {
  closeCheckpointCard,
  stepCheckpoint,
  useCheckpointView,
} from "@/features/checkpoints/select-checkpoint";
import { departureMs } from "@/features/playback/playback-format";
import { clampHour, MAX_SLIDER_HOUR, wholeHour } from "@/features/playback/playback-hour";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { RiskDetails } from "@/features/risk/risk-details";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { viewedRoute } from "@/features/routes/route-focus";
import {
  CARD_CLOSE,
  CARD_OPEN,
  CARD_START_SCALE,
  CARD_STEP,
  cameraMotion,
  motionTransition,
  stepOf,
  timingOf,
} from "@/features/routes/route-map-motion";
import { routeFocusStore } from "@/features/routes/use-route-focus";

/** Whether `position` projects inside the visible map area (the map less the layout's cards). */
function isOnScreen({
  map,
  position,
  padding,
}: {
  map: MaplibreMap;
  position: readonly [number, number];
  padding: { top: number; right: number; bottom: number; left: number };
}): boolean {
  const point = map.project([position[0], position[1]]);
  const container = map.getContainer();
  return (
    point.x >= padding.left &&
    point.x <= container.clientWidth - padding.right &&
    point.y >= padding.top &&
    point.y <= container.clientHeight - padding.bottom
  );
}

/** The open card's Route and Checkpoint, or null when closed, gone, or not the selected Route. */
function useOpenCheckpoint(plan: PlanResponse) {
  const open = useCheckpointView((s) => s.open);
  const selectedId = useStore(routeFocusStore, (s) => s.selectedId);
  if (!open) return null;
  const viewed = viewedRoute(plan, selectedId);
  if (viewed.route.id !== open.routeId) return null;
  const checkpoint = viewed.route.checkpoints[open.index];
  return checkpoint ? { ...viewed, checkpoint, at: open.index } : null;
}

/**
 * Keeps the card's state honest: it closes when another Route is selected, when a playback
 * starts, and when a new Trip plan no longer has its Checkpoint.
 */
function useCloseCardOn(plan: PlanResponse, shown: boolean) {
  const phase = usePlaybackStore((s) => s.phase);
  useEffect(() => {
    if (phase !== "idle") closeCheckpointCard();
  }, [phase]);
  useEffect(
    () =>
      routeFocusStore.subscribe((state, prev) => {
        if (state.selectedId !== prev.selectedId) closeCheckpointCard();
      }),
    [],
  );
  useEffect(() => {
    if (!shown && useCheckpointView.getState().open) closeCheckpointCard();
  }, [plan, shown]);
  // The card goes with its overlays (the Trip editor opening over the plan).
  useEffect(() => () => void closeCheckpointCard(), []);
}

/** Closes the card and gives focus back to its opener, else to the Trip card's `/` target. */
function dismiss() {
  const back =
    closeCheckpointCard() ?? document.querySelector<HTMLElement>("[aria-keyshortcuts='/']");
  back?.focus({ preventScroll: true });
}

/**
 * The anchored Checkpoint card (spec: Map presentation): opened from a key node, a visible
 * Checkpoint or Worst checkpoint, it sits beside its Checkpoint on the map and follows the
 * camera. It shows the ETA and mile, the miles the Checkpoint covers, its Risk level (or
 * Unknown, never Low), the deciding and other conditions and the Load rule effect.
 * **Previous** and **Next** step along the selected Route; the camera pans only when the next
 * Checkpoint is off screen. Escape or ✕ closes it and focus returns to its opener. Renders
 * inside `<Map>` (MapShell's `mapOverlays`).
 */
export function CheckpointCard({ plan }: { plan: PlanResponse }) {
  const shown = useOpenCheckpoint(plan);
  useCloseCardOn(plan, shown !== null);
  // On a phone the open Checkpoint's detail replaces the results sheet's content
  // (`CheckpointDetail`); no card floats on the map. The rules above still close it.
  const phone = useIsPhone();
  usePanToSteppedOnPhone(phone ? shown : null);
  return phone ? null : <AnchoredCheckpointCard plan={plan} shown={shown} />;
}

type Shown = NonNullable<ReturnType<typeof useOpenCheckpoint>>;

/** The anchored card itself, on desktop. */
function AnchoredCheckpointCard({ plan, shown }: { plan: PlanResponse; shown: Shown | null }) {
  const ref = useRef<HTMLElement>(null);
  const open = shown !== null;

  // Focus moves into the card when it opens, so Escape and Tab work from there.
  useEffect(() => {
    if (open) ref.current?.focus({ preventScroll: true });
  }, [open]);

  // Escape closes it while focus is nowhere in particular (after a click on the map).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const active = document.activeElement;
      if (active && active !== document.body && !active.closest(".maplibregl-map")) return;
      dismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // A step that disables the pressed button (the first or last Checkpoint) keeps focus inside.
  const at = shown?.at;
  useEffect(() => {
    const active = document.activeElement;
    const lost =
      active === document.body || (active instanceof HTMLButtonElement && active.disabled);
    if (at !== undefined && lost) {
      ref.current?.focus({ preventScroll: true });
    }
  }, [at]);

  // It grows from its marker and shrinks back on close (`CARD_OPEN`, `CARD_CLOSE`).
  return (
    <AnimatePresence>
      {shown ? (
        <CheckpointCardBody
          key="checkpoint-card"
          ref={ref}
          plan={plan}
          route={shown.route}
          letter={String.fromCharCode(65 + shown.index)}
          checkpoint={shown.checkpoint}
          at={shown.at}
        />
      ) : null}
    </AnimatePresence>
  );
}

type CheckpointCardBodyProps = {
  ref: Ref<HTMLElement>;
  plan: PlanResponse;
  route: PlanRoute;
  letter: string;
  checkpoint: Checkpoint;
  /** Its index on the Route. */
  at: number;
};

function CheckpointCardBody({ ref, plan, route, letter, checkpoint, at }: CheckpointCardBodyProps) {
  const units = useUnits();
  const map = useMap().current?.getMap();
  const camera = useMapCamera();
  const reduced = usePrefersReducedMotion();
  // While it closes it is no longer the dialog: hidden from assistive tech and inert.
  const present = useIsPresent();
  const count = route.checkpoints.length;

  const step = (k: number) => {
    const next = route.checkpoints[k];
    if (!next) return;
    stepCheckpoint(k);
    const padding = camera.pads().idle;
    if (map && !isOnScreen({ map, position: next.position, padding })) {
      void camera.easeTo({
        center: next.position,
        padding,
        ...cameraMotion(stepOf(CARD_STEP, "pan"), reduced),
      });
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    }
  };

  const glide = timingOf(stepOf(CARD_STEP, "glide"), reduced);
  const scale = reduced ? 1 : CARD_START_SCALE;
  const dialog = present
    ? {
        role: "dialog",
        "aria-modal": false,
        "aria-label": `Checkpoint · ${units.milepost(checkpoint.distance_mi)} · Route ${letter}`,
        "data-testid": "checkpoint-card",
      }
    : { "aria-hidden": true, inert: true };
  return (
    <AnchoredCard
      ref={present ? ref : undefined}
      position={checkpoint.position}
      glide={{ duration: glide.duration, ease: cssEase(glide.ease) }}
      {...dialog}
      tabIndex={-1}
      className="w-72 outline-none"
      onKeyDown={onKeyDown}
    >
      <motion.div
        className="floating-card"
        // The anchor's point, set on the section by AnchoredCard, so it grows from the marker.
        style={{ transformOrigin: "inherit" }}
        initial={{ opacity: 0, scale }}
        animate={{
          opacity: 1,
          scale: 1,
          transition: motionTransition(stepOf(CARD_OPEN, "card"), reduced),
        }}
        exit={{
          opacity: 0,
          scale,
          transition: motionTransition(stepOf(CARD_CLOSE, "card"), reduced),
        }}
      >
        <div className="flex items-center justify-between gap-2 border-b py-1.5 pr-1.5 pl-3">
          <h2 className="text-sm font-bold">Checkpoint · Route {letter}</h2>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close checkpoint card"
            onClick={dismiss}
          >
            <X />
          </Button>
        </div>
        <CheckpointFacts plan={plan} route={route} checkpoint={checkpoint} at={at} />
        <CheckpointSteps at={at} count={count} onStep={step} />
      </motion.div>
    </AnchoredCard>
  );
}

type FactsProps = {
  plan: PlanResponse;
  route: PlanRoute;
  checkpoint: Checkpoint;
  /** Its index on the Route. */
  at: number;
};

/**
 * What a Checkpoint says: its mile and Risk level, ETA, the miles it covers, the deciding
 * and other conditions, the Load rule effect and a jump to its hour. Previous and Next
 * cross-fade it in (`CARD_STEP`).
 */
function CheckpointFacts({ plan, route, checkpoint, at }: FactsProps) {
  const units = useUnits();
  const reduced = usePrefersReducedMotion();
  const etaH = (Date.parse(checkpoint.eta_utc) - departureMs(route)) / 3_600_000;
  const known = checkpoint.risk_level !== "unknown";
  return (
    <motion.div
      key={at}
      className="flex flex-col gap-2 p-3 text-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={motionTransition(stepOf(CARD_STEP, "content"), reduced)}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium tabular-nums">{units.milepost(checkpoint.distance_mi)}</span>
        <LevelLabel level={checkpoint.risk_level} />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">ETA</dt>
        <dd className="font-semibold">
          {formatEta({ etaUtc: checkpoint.eta_utc, timeZone: plan.timezone })}
        </dd>
        <dt className="text-muted-foreground">Covers</dt>
        <dd>{units.levelDistance(checkpoint.owned_mi)}</dd>
      </dl>
      <RiskDetails checkpoint={checkpoint} />
      {known && !checkpoint.load_rule ? (
        <p className="m-0 text-xs">
          <span className="text-muted-foreground">Load rule: </span>
          none applies at this Load weight.
        </p>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        className="w-full"
        disabled={etaH > MAX_SLIDER_HOUR}
        onClick={() => usePlaybackStore.getState().setHour(wholeHour(clampHour(etaH)))}
      >
        <Clock data-icon="inline-start" />
        Show this hour on the timeline
      </Button>
    </motion.div>
  );
}

/** Previous, "Checkpoint N of M" and Next along the selected Route. */
function CheckpointSteps({
  at,
  count,
  onStep,
}: {
  at: number;
  count: number;
  onStep: (index: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-t px-1.5 py-1.5">
      <Button variant="ghost" size="sm" disabled={at <= 0} onClick={() => onStep(at - 1)}>
        <ChevronLeft data-icon="inline-start" />
        Previous
      </Button>
      <span className="text-xs text-muted-foreground tabular-nums">
        Checkpoint {at + 1} of {count}
      </span>
      <Button variant="ghost" size="sm" disabled={at >= count - 1} onClick={() => onStep(at + 1)}>
        Next
        <ChevronRight data-icon="inline-end" />
      </Button>
    </div>
  );
}

/**
 * Phone: Previous and Next pan the camera to the stepped Checkpoint only when it is off
 * screen, as the anchored card does. Runs inside `<Map>`, where the map can project; the
 * sheet's detail only steps.
 */
function usePanToSteppedOnPhone(shown: Shown | null) {
  const map = useMap().current?.getMap();
  const camera = useMapCamera();
  const reduced = usePrefersReducedMotion();
  const last = useRef<{ routeId: string; at: number } | null>(null);
  const routeId = shown?.route.id;
  const at = shown?.at;
  const position = shown?.checkpoint.position;
  useEffect(() => {
    const before = last.current;
    last.current = routeId !== undefined && at !== undefined ? { routeId, at } : null;
    // Opening a Checkpoint never moves the camera; only a step along the same Route does.
    if (!before || before.routeId !== routeId || before.at === at || !position || !map) return;
    const padding = camera.pads().idle;
    if (isOnScreen({ map, position, padding })) return;
    void camera.easeTo({
      center: position,
      padding,
      ...cameraMotion(stepOf(CARD_STEP, "pan"), reduced),
    });
  }, [routeId, at, position, map, camera, reduced]);
}

type CheckpointDetailProps = {
  plan: PlanResponse;
  /** `phone`: the results sheet's content while a Checkpoint is open. */
  variant: "phone";
  /** Back to Route: closes the detail; the sheet puts focus back. */
  onBack: () => void;
};

/**
 * Phone: the open Checkpoint's detail, which replaces the results sheet's content (spec:
 * Phone layout) with the same facts and Previous and Next as the anchored card, and
 * **Back to Route** instead of ✕. Escape goes back too. Renders nothing when no Checkpoint
 * of the selected Route is open.
 */
export function CheckpointDetail({ plan, onBack }: CheckpointDetailProps) {
  const shown = useOpenCheckpoint(plan);
  const units = useUnits();
  const ref = useRef<HTMLElement>(null);
  const open = shown !== null;
  useEffect(() => {
    if (open) ref.current?.focus({ preventScroll: true });
  }, [open]);
  if (!shown) return null;
  const { route, checkpoint, at } = shown;
  const letter = String.fromCharCode(65 + shown.index);
  const name = `Checkpoint · ${units.milepost(checkpoint.distance_mi)} · Route ${letter}`;
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={name}
      data-testid="checkpoint-detail"
      className="flex flex-col outline-none"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }}
    >
      <div className="flex items-center justify-between gap-2 border-b px-1.5 py-1.5">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft data-icon="inline-start" />
          Back to Route
        </Button>
        <h2 className="pr-2 text-sm font-bold">Checkpoint · Route {letter}</h2>
      </div>
      <CheckpointFacts plan={plan} route={route} checkpoint={checkpoint} at={at} />
      <CheckpointSteps at={at} count={route.checkpoints.length} onStep={stepCheckpoint} />
    </section>
  );
}

/** A Risk level as icon plus text, the icon in the level's colour; Unknown says Unknown. */
function LevelLabel({ level }: { level: RiskLevel }) {
  const { icon: Icon, label } = RISK_STYLES[level];
  return (
    <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
      <Icon aria-hidden className="size-3.5" style={{ color: riskCssColor(level) }} />
      {label}
    </span>
  );
}
