import { useEffect, useState } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { MapPin } from "lucide-react";
import { Layer, Marker, Source, useMap, type MarkerDragEvent } from "react-map-gl/maplibre";

import type { LonLat, Place } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import {
  BACK_TO_TRIP,
  CONFIRM_PIN,
  FIRST_PIN,
  MOVE_PIN,
  PIN_DROP_PX,
  motionTransition,
  stepOf,
} from "@/features/map-pick/pick-sequences";
import {
  formatCoordinate,
  pickAt,
  useDragPin,
  usePickStore,
  useShownPin,
  type PickField,
} from "@/features/map-pick/pick-store";
import { useTripStore } from "@/features/trip-form/trip-store";
import { useRevealStore } from "@/features/reveal/reveal-store";
import { PIN_DROP } from "@/features/planning-status/waiting-sequences";

const NAME: Record<PickField, string> = { origin: "Origin", destination: "Destination" };

/**
 * The Trip's endpoint pins while the editor draft is open: each set endpoint as a fixed,
 * confirmed pin, and the endpoint being picked as a draggable provisional pin. Drawn with
 * MapLibre markers, inside `<Map>`.
 */
export function EndpointPins({ onConfirm }: { onConfirm: () => void }) {
  const draftOpen = useTripStore((s) => s.draft !== null);
  const waiting = useRevealStore((s) => s.phase === "waiting");
  if (!draftOpen) return waiting ? <WaitingPins /> : null;
  return (
    <>
      <EndpointPin field="origin" onConfirm={onConfirm} />
      <EndpointPin field="destination" onConfirm={onConfirm} />
    </>
  );
}

function EndpointPin({ field, onConfirm }: { field: PickField; onConfirm: () => void }) {
  const picking = usePickStore((s) => s.field === field && !s.confirming && s.pin !== null);
  const place = useTripStore((s) => s.draft?.[field] ?? null);
  return (
    <>
      {/* The provisional pin fades out where it was when the session ends. */}
      <AnimatePresence>
        {picking ? <ProvisionalPin key="provisional" field={field} onConfirm={onConfirm} /> : null}
      </AnimatePresence>
      {!picking && place ? <ConfirmedPin field={field} place={place} /> : null}
    </>
  );
}

/**
 * While the Waiting card shows (ticket 09), the submitted Trip's two endpoints as confirmed
 * pins. They drop in on their step of the Waiting sequence (Run demo: both; a planning action
 * from the editor: only the ones that were not already on the map, which is none, as the
 * editor's pins stay where they were).
 */
function WaitingPins() {
  const request = useTripStore((s) => s.submitted?.request ?? null);
  const demo = useRevealStore((s) => s.waitingKind === "demo");
  const reducedMotion = usePrefersReducedMotion();
  if (!request) return null;
  const drop = demo && !reducedMotion;
  return (
    <>
      <ConfirmedPin field="origin" place={request.origin} drop={drop} />
      <ConfirmedPin field="destination" place={request.destination} drop={drop} />
    </>
  );
}

function ConfirmedPin({
  field,
  place,
  drop = false,
}: {
  field: PickField;
  place: Place;
  /** Drops into place on the Run demo Waiting sequence's `pins` step. */
  drop?: boolean;
}) {
  // Just confirmed: the pin changes from the provisional to the confirmed style.
  const restyles = usePickStore((s) => s.confirming && s.field === field);
  return (
    <Marker longitude={place.lon} latitude={place.lat} anchor="bottom">
      <div
        data-testid={`endpoint-pin-${field}`}
        data-pin="confirmed"
        role="img"
        aria-label={`${NAME[field]}: ${place.label}`}
      >
        {drop ? (
          <motion.div
            initial={{ y: -PIN_DROP_PX, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{
              delay: PIN_DROP.at / 1000,
              duration: PIN_DROP.duration / 1000,
              ease: PIN_DROP.bezier,
            }}
          >
            <PinGlyph field={field} look="confirmed" />
          </motion.div>
        ) : (
          <PinGlyph field={field} look={restyles ? "confirming" : "confirmed"} />
        )}
      </div>
    </Marker>
  );
}

/**
 * The provisional pin. A drag moves the MapLibre marker itself; only its start and end touch
 * the session store, and the pill's read-out follows `useDragPin`. A drop runs the same
 * check as a map click (`pickAt`); a rejected drop puts the marker back where it was. Enter on the focused pin
 * confirms it. The first pin of a session drops 12 px into place, without a bounce.
 */
function ProvisionalPin({ field, onConfirm }: { field: PickField; onConfirm: () => void }) {
  const map = useMap().current?.getMap();
  const shown = useShownPin();
  const reducedMotion = usePrefersReducedMotion();
  const [drops] = useState(() => usePickStore.getState().lastMove === "drop");
  // Back to Trip fades the pin out; a confirmed pin is replaced by its confirmed style.
  const fadesOut = usePickStore((s) => !s.confirming && s.ended !== "confirm");
  // While it fades out it is no longer the pin: not named, not focusable, not draggable.
  const present = useIsPresent();
  if (!shown) return null;
  const dragTo = (e: MarkerDragEvent): LonLat => [
    e.target.getLngLat().lng,
    e.target.getLngLat().lat,
  ];
  const drop = stepOf(FIRST_PIN, "pin");
  const fade = stepOf(BACK_TO_TRIP, "pin");
  return (
    <Marker
      longitude={shown[0]}
      latitude={shown[1]}
      anchor="bottom"
      draggable={present}
      onDragStart={(e) => {
        useDragPin.setState({ position: dragTo(e) });
        usePickStore.getState().setDragging(true);
      }}
      onDrag={(e) => useDragPin.setState({ position: dragTo(e) })}
      onDragEnd={(e) => {
        const position = dragTo(e);
        useDragPin.setState({ position: null });
        usePickStore.getState().setDragging(false);
        if (!map || !pickAt(map, position, "drag")) e.target.setLngLat(shown);
      }}
    >
      <motion.button
        type="button"
        data-testid={present ? `endpoint-pin-${field}` : undefined}
        data-pin={present ? "provisional" : "leaving"}
        inert={!present}
        aria-label={`Provisional ${field} at ${formatCoordinate(shown)}. Press Enter to set as ${field}.`}
        className="block cursor-grab rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
        initial={drops && !reducedMotion ? { y: -PIN_DROP_PX, opacity: 0 } : false}
        animate={{ y: 0, opacity: 1 }}
        exit={{
          opacity: 0,
          transition: fadesOut ? motionTransition(fade, reducedMotion) : { duration: 0 },
        }}
        transition={motionTransition(drop, reducedMotion)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          onConfirm();
        }}
      >
        <PinGlyph field={field} look="provisional" grounded={!drops || reducedMotion} />
      </motion.button>
    </Marker>
  );
}

const RESTYLE = stepOf(CONFIRM_PIN, "pin-style");

/** Provisional pins are pale; confirmed pins are filled. A just-confirmed pin fills in. */
const LOOK = {
  origin: {
    provisional: "fill-emerald-100",
    confirmed: "fill-emerald-600 text-white",
    starting: "starting:fill-emerald-100 starting:text-emerald-700",
  },
  destination: {
    provisional: "fill-primary/15",
    confirmed: "fill-primary text-white",
    starting: "starting:fill-primary/15 starting:text-primary",
  },
} as const;

function PinGlyph({
  field,
  look,
  grounded = true,
}: {
  field: PickField;
  look: "provisional" | "confirming" | "confirmed";
  /** False while the first pin drops: its shadow grows as it lands. */
  grounded?: boolean;
}) {
  const style = LOOK[field];
  return (
    <MapPin
      aria-hidden
      strokeWidth={1.75}
      style={{ transitionDuration: `${RESTYLE.duration}ms` }}
      className={cn(
        "size-8 transition-[fill,color,filter] ease-(--ease-out)",
        grounded ? "drop-shadow-md" : "drop-shadow-md starting:drop-shadow-none",
        field === "origin" ? "text-emerald-700" : "text-primary",
        look === "provisional" ? style.provisional : style.confirmed,
        look === "confirming" && style.starting,
      )}
    />
  );
}

const CONNECTOR_SOURCE = "pick-snap-connector";
const SNAP_FADE = stepOf(MOVE_PIN, "snap-guide");

/**
 * The snap suggestion: a ghost point on the road and a dashed connector to the exact pin.
 * They fade in, and hide while the pin is dragged. Drawn with a MapLibre marker and a line
 * layer.
 */
export function SnapGuide() {
  const pin = usePickStore((s) => s.pin);
  const snap = usePickStore((s) => s.snap);
  const dragging = usePickStore((s) => s.dragging);
  const reducedMotion = usePrefersReducedMotion();
  if (!pin || !snap || dragging) return null;
  return (
    <>
      <SnapConnector from={pin} to={snap.position} />
      <Marker longitude={snap.position[0]} latitude={snap.position[1]} anchor="center">
        <motion.div
          data-testid="snap-ghost"
          aria-hidden
          className="size-3.5 rounded-full border-2 border-primary bg-white/70 shadow"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={motionTransition(SNAP_FADE, reducedMotion)}
        />
      </Marker>
    </>
  );
}

/** The dashed connector. It mounts transparent and fades in through MapLibre's transition. */
function SnapConnector({ from, to }: { from: LonLat; to: LonLat }) {
  const [opacity, setOpacity] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOpacity(1));
    return () => cancelAnimationFrame(frame);
  }, []);
  const line = {
    type: "Feature" as const,
    properties: {},
    geometry: { type: "LineString" as const, coordinates: [from, to] },
  };
  return (
    <Source id={CONNECTOR_SOURCE} type="geojson" data={line}>
      <Layer
        id={`${CONNECTOR_SOURCE}-line`}
        type="line"
        paint={{
          "line-color": "#2563eb",
          "line-width": 2,
          "line-dasharray": [2, 2],
          "line-opacity": opacity,
          "line-opacity-transition": { duration: SNAP_FADE.duration, delay: 0 },
        }}
      />
    </Source>
  );
}
