import { useEffect, useRef, useState } from "react";
import { create } from "zustand";

import type { LonLat, Place } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { EASES } from "@/shared/motion/easing";
import { checkMapPoint, type WaterProbeMap } from "@/features/map-pick/pick-point";
import { MOVE_PIN, stepOf } from "@/features/map-pick/pick-sequences";
import type { RoadPoint } from "@/features/map-pick/road-snap";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import { editTrip, useTripStore } from "@/features/trip-form/trip-store";

export type PickField = "origin" | "destination";

/** The endpoint-specific confirm action: only the field being picked can be set. */
export const SET_AS: Record<PickField, string> = {
  origin: "Set as origin",
  destination: "Set as destination",
};

/** How the pin got to its spot: dropped by the first click, glided by a later one, dragged, snapped. */
export type PinMove = "drop" | "glide" | "drag" | "snap";

/** Where a session's first pin came from: the map, or **Use current location**. */
export type PickSource = { kind: "map" } | { kind: "location"; accuracyM: number };

/**
 * One endpoint-picking session (spec: Map mode). It is tied to the field that opened it;
 * the pin stays provisional, and costs no request, until **Set as origin** or **Set as
 * destination** confirms it.
 */
type PickState = {
  /** The field being picked, or null outside a session. */
  field: PickField | null;
  /** That endpoint's value when the session began; Back to Trip restores it. */
  startValue: Place | null;
  source: PickSource;
  /** The provisional pin, exact or snapped; null before the first click. */
  pin: LonLat | null;
  /** How the pin last got where it is; the pin's motion follows it (drop, glide, none). */
  lastMove: PinMove | null;
  /** A drivable road point near the pin, from loaded tiles only; null for none. */
  snap: RoadPoint | null;
  /** Why the last click placed no pin (outside the US and Canada, on water). */
  rejection: string | null;
  /** True while the pin is being dragged; set at the start and end only, never per frame. */
  dragging: boolean;
  /** The pin was confirmed; the session ends as the editor returns. Clicks no longer move it. */
  confirming: boolean;
  /** How the last session ended, which picks the pill's exit motion; null before any. */
  ended: SessionEnd | null;
};

/** A session ends by confirming its pin, or by going back (Back to Trip, Cancel, Reset). */
export type SessionEnd = "confirm" | "back";

type PickActions = {
  /** Starts picking `field`, saving its current value. A location fix starts with a pin. */
  start: (session: {
    field: PickField;
    startValue: Place | null;
    pin?: LonLat;
    source?: PickSource;
  }) => void;
  /** Places or moves the provisional pin. The snap is found again for the new spot. */
  place: (pin: LonLat, how: "click" | "drag") => void;
  reject: (message: string) => void;
  setSnap: (snap: RoadPoint | null) => void;
  /** **Snap to road**: moves only the provisional pin onto the road point. */
  snapToRoad: () => void;
  setDragging: (dragging: boolean) => void;
  /** The endpoint action ran: the pin is no longer provisional. */
  confirm: () => void;
  /** Ends the session (confirmed, cancelled or reset). */
  stop: (ended?: SessionEnd) => void;
};

const IDLE: PickState = {
  field: null,
  startValue: null,
  source: { kind: "map" },
  pin: null,
  lastMove: null,
  snap: null,
  rejection: null,
  dragging: false,
  confirming: false,
  ended: null,
};

export const usePickStore = create<PickState & PickActions>()((set, get) => ({
  ...IDLE,
  start: ({ field, startValue, pin, source = { kind: "map" } }) =>
    set({
      ...IDLE,
      field,
      startValue,
      source,
      pin: pin ?? null,
      // A location fix drops its pin; an existing endpoint is already in place.
      lastMove: pin && source.kind === "location" ? "drop" : null,
    }),
  place: (pin, how) => {
    const current = get();
    if (current.field === null || current.confirming) return;
    const lastMove: PinMove = how === "drag" ? "drag" : current.pin ? "glide" : "drop";
    set({ pin, lastMove, snap: null, rejection: null });
  },
  reject: (rejection) => {
    if (get().field === null) return;
    set({ rejection });
  },
  setSnap: (snap) => {
    if (get().field === null || get().pin === null) return;
    set({ snap });
  },
  snapToRoad: () => {
    const { snap, field } = get();
    if (field === null || snap === null) return;
    set({ pin: snap.position, lastMove: "snap", snap: null });
  },
  setDragging: (dragging) => set({ dragging }),
  confirm: () => {
    if (get().field !== null && get().pin !== null) set({ confirming: true, snap: null });
  },
  stop: (ended = "back") => {
    if (get().field !== null) set({ ...IDLE, ended });
  },
}));

/**
 * Moves the provisional pin to `position` by a click or a drag, if `checkMapPoint` allows it.
 * Otherwise the pin stays where it was and the pill says why. True when the pin moved.
 */
export function pickAt(map: WaterProbeMap, position: LonLat, how: "click" | "drag"): boolean {
  const check = checkMapPoint(map, position);
  if (check.ok) usePickStore.getState().place(position, how);
  else usePickStore.getState().reject(check.message);
  return check.ok;
}

/**
 * The pin's position while it is being dragged. It is its own store so only the pill's
 * coordinate read-out follows the pointer; the session store changes when the drag ends.
 */
export const useDragPin = create<{ position: LonLat | null }>()(() => ({ position: null }));

const GLIDE = stepOf(MOVE_PIN, "pin");

/**
 * Where the provisional pin is drawn. A later click or **Snap to road** glides it from where
 * it was to the new point (spec: Map picking); a drop, a drag or reduced motion puts it
 * there at once. Only the pin and its confirmation follow the glide, for a few frames; the
 * session store changes once. After the session ends it keeps the last position, so the
 * pin can fade out where it was.
 */
export function useShownPin(): LonLat | null {
  const pin = usePickStore((s) => s.pin);
  const move = usePickStore((s) => s.lastMove);
  const reducedMotion = usePrefersReducedMotion();
  const glides = !reducedMotion && (move === "glide" || move === "snap");
  const [at, setAt] = useState(pin);
  // Where the pin is drawn right now, read when the next glide starts.
  const atRef = useRef(pin);

  useEffect(() => {
    if (!pin) return;
    const from = atRef.current;
    const show = (to: LonLat) => {
      atRef.current = to;
      setAt(to);
    };
    let frame = 0;
    if (!glides || !from) {
      frame = requestAnimationFrame(() => show(pin));
      return () => cancelAnimationFrame(frame);
    }
    const start = performance.now();
    const ease = EASES[GLIDE.ease].fn;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE.duration);
      const k = ease(t);
      show([from[0] + (pin[0] - from[0]) * k, from[1] + (pin[1] - from[1]) * k]);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [pin, glides]);

  if (!pin) return at;
  // Until the glide catches up with a new pin, draw it where it was.
  return glides && at ? at : pin;
}

/** "41.7470° N, 88.0503° W": a coordinate for people, four decimals (about 10 m). */
export function formatCoordinate([lon, lat]: LonLat): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lon).toFixed(4)}° ${ew}`;
}

/**
 * **Choose on map** (or a current-location fix, which brings its pin): starts a session for
 * `field`, saving its value in the editor draft. A set endpoint becomes the provisional pin.
 * The editor stays open behind the session, so every other draft value and its own state
 * come back with it.
 */
export function startPicking(field: PickField, first?: { pin: LonLat; source: PickSource }): void {
  const startValue = useTripStore.getState().draft?.[field] ?? null;
  useEditorStore.getState().setMenuField(null);
  usePickStore.getState().start({
    field,
    startValue,
    // Editing a set endpoint starts with its pin, ready to drag.
    pin: first?.pin ?? (startValue ? [startValue.lon, startValue.lat] : undefined),
    source: first?.source,
  });
}

/**
 * **Back to Trip** or Escape: drops the provisional pin, puts the endpoint back as it was
 * when the session began, and returns to the editor on that field.
 */
export function backToTrip(): void {
  const { field, startValue } = usePickStore.getState();
  if (field === null) return;
  const draft = useTripStore.getState().draft;
  if (draft && draft[field] !== startValue) editTrip({ [field]: startValue });
  usePickStore.getState().stop("back");
  useEditorStore.getState().focus(field);
}

/** The other endpoint of a Trip. */
export function oppositeOf(field: PickField): PickField {
  return field === "origin" ? "destination" : "origin";
}
