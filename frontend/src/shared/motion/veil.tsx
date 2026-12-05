import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { create } from "zustand";

import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cssEase } from "@/shared/motion/easing";

/** The shown veil's opacity: a white wash of 6 to 8 percent over the map (spec). */
export const VEIL_OPACITY = 0.07;

/** Under reduced motion every veil fade is this plain opacity change. */
const REDUCED_FADE_MS = 150;

type VeilState = {
  /** The opacity the veil is fading to: 0 or VEIL_OPACITY. */
  opacity: number;
  /** Length of the fade to `opacity`. */
  durationMs: number;
};

const useVeilStore = create<VeilState>(() => ({ opacity: 0, durationMs: 0 }));

/** Fade the veil in over `durationMs` (from the caller's sequence data). */
function show({ durationMs }: { durationMs: number }): void {
  useVeilStore.setState({ opacity: VEIL_OPACITY, durationMs });
}

/** Fade the veil out over `durationMs`. */
function hide({ durationMs }: { durationMs: number }): void {
  useVeilStore.setState({ opacity: 0, durationMs });
}

/**
 * Drive the map veil. `opacity` is the target the veil is fading to, not the frame on
 * screen. Tickets drive it from their sequence data and never edit this file.
 */
// oxlint-disable-next-line react/only-export-components -- the veil's control lives with it (ticket 00a).
export function useVeil(): {
  show: typeof show;
  hide: typeof hide;
  opacity: number;
} {
  const opacity = useVeilStore((state) => state.opacity);
  return { show, hide, opacity };
}

/**
 * The veil layer: a white wash over the map canvas (and the deck.gl layers drawn into it),
 * under markers, popups, map controls and the cards. It never takes input and has no blur.
 * Render it once, inside MapShell's `<Map>`.
 *
 * MapLibre puts markers and popups in the canvas container after the canvas, so the veil is
 * placed right after the canvas there; later siblings paint over it.
 */
export function MapVeil() {
  const map = useMap().current?.getMap();
  // One host element for the component's life, attached next to the canvas once it exists.
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.dataset.slot = "map-veil-host";
    return element;
  });
  const { opacity, durationMs } = useVeilStore();
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    if (!map) return;
    map.getCanvas().after(host);
    return () => host.remove();
  }, [map, host]);

  if (!map) return null;
  const fadeMs = reducedMotion ? REDUCED_FADE_MS : durationMs;
  return createPortal(
    <div
      aria-hidden
      data-testid="map-veil"
      data-veil={opacity > 0 ? "shown" : "hidden"}
      className="pointer-events-none absolute inset-0 bg-white"
      style={{ opacity, transition: `opacity ${fadeMs}ms ${cssEase("out")}` }}
    />,
    host,
  );
}
