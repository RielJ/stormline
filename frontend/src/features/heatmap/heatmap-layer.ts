import type { Layer } from "@deck.gl/core";
import { BitmapLayer } from "@deck.gl/layers";
import { useEffect, useMemo, useRef, useState } from "react";

import type { HeatmapResponse } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { createSequenceController } from "@/shared/motion/sequence";
import { HEATMAP_FADE } from "@/features/reveal/reveal-sequences";
import { riskZonesOf } from "@/features/heatmap/heatmap-image";
import { crossFade, type RiskZones } from "@/features/heatmap/risk-zones";
import { useRiskZonesToggle } from "@/features/heatmap/risk-zones-toggle";

const NO_LAYERS: Layer[] = [];
/** Linear filtering keeps the zones' soft edges and contours smooth when zoomed in. */
const SMOOTH = { minFilter: "linear", magFilter: "linear" } as const;
/** Idle time to leave unused when painting more hours, in ms. */
const IDLE_MARGIN_MS = 4;
/** Without requestIdleCallback (Safari), paint for this long per task, in ms. */
const TASK_BUDGET_MS = 8;

type Painted = { zones: RiskZones; images: readonly (ImageData | undefined)[] };

type Deadline = { timeRemaining(): number };
type Cancel = () => void;

function whenIdle(run: (deadline: Deadline) => void): Cancel {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(run, { timeout: 200 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(() => {
    const until = performance.now() + TASK_BUDGET_MS;
    run({ timeRemaining: () => until - performance.now() });
  });
  return () => clearTimeout(id);
}

/**
 * Paint every hour's image of `zones`, nearest the shown hour first. The shown hour and the
 * next are painted at once (this runs after the first map frame); the rest in idle chunks.
 * `onPainted` gets the images so far, but only when the shown pair was missing from the
 * last call or every hour is done: each call adds layers and so redraws the map, and a
 * redraw per chunk keeps a slow GPU busy for seconds.
 */
function paintAllHours(
  zones: RiskZones,
  hours: number,
  shownHour: () => number,
  onPainted: (images: readonly (ImageData | undefined)[]) => void,
): Cancel {
  const images: (ImageData | undefined)[] = Array.from({ length: hours });
  const pending = new Set(images.keys());
  const paintNearest = () => {
    const { base } = crossFade(shownHour(), hours - 1);
    let next = -1;
    let best = Infinity;
    for (const h of pending) {
      // Ahead of the shown hour first: playback moves forward.
      const distance = h >= base ? h - base : base - h + 0.5;
      if (distance < best) [next, best] = [h, distance];
    }
    pending.delete(next);
    images[next] = new ImageData(zones.paint(next), zones.width, zones.height);
  };

  let published: readonly (ImageData | undefined)[] = [];
  const publish = () => {
    published = images.slice();
    onPainted(published);
  };
  const shownPairMissing = () => {
    const { base, over } = crossFade(shownHour(), hours - 1);
    return !published[base] || !published[over];
  };

  paintNearest();
  if (pending.size > 0) paintNearest();
  publish();

  let cancel: Cancel = () => {};
  const chunk = (deadline: Deadline) => {
    do paintNearest();
    while (pending.size > 0 && deadline.timeRemaining() > IDLE_MARGIN_MS);
    if (pending.size === 0 || shownPairMissing()) publish();
    if (pending.size > 0) cancel = whenIdle(chunk);
  };
  if (pending.size > 0) cancel = whenIdle(chunk);
  return () => cancel();
}

const FADE_IN = [{ target: "heatmap", ...HEATMAP_FADE }] as const;

/**
 * The Heatmap's opacity as it fades in (spec: Reveal): 0 until `ready`, then up to full over
 * the fade, from the frame it became ready. It fades once per Heatmap.
 */
function useFadeIn(ready: boolean): number {
  const reducedMotion = usePrefersReducedMotion();
  const [opacity, setOpacity] = useState(0);
  useEffect(() => {
    if (!ready) return;
    const controller = createSequenceController({
      sequence: FADE_IN,
      reducedMotion,
      onFrame: (frame) => setOpacity(frame[0]?.progress ?? 1),
    });
    void controller.play();
    return () => {
      controller.stop();
      setOpacity(0);
    };
  }, [ready, reducedMotion]);
  return ready ? opacity : 0;
}

/**
 * The smooth risk zones: one BitmapLayer per Slider hour, painted when the Heatmap arrives
 * and uploaded once. `hour` is the fractional Slider hour from the playback store: the hour
 * it falls in fades out as the next fades in on top (`crossFade`), so the zones blend
 * between hours. Moving the slider only changes `visible` and `opacity`; nothing is
 * repainted or fetched (story 63, ADR-0009).
 *
 * The zones fade in once they are painted and `fadeIn` allows it: the reveal holds them back
 * until the result surfaces have entered, so the two never compete for attention. The dock's
 * Risk zones toggle (`useRiskZonesToggle`) hides and shows them.
 */
export function useHeatmapLayers(
  heatmap: HeatmapResponse | undefined,
  hour: number,
  fadeIn = true,
): Layer[] {
  const zones = useMemo(() => (heatmap ? riskZonesOf(heatmap) : null), [heatmap]);
  const hours = heatmap?.risk.length ?? 0;
  const [painted, setPainted] = useState<Painted | null>(null);
  const hourRef = useRef(hour);
  useEffect(() => {
    hourRef.current = hour;
  }, [hour]);

  useEffect(() => {
    if (!zones || hours === 0) return;
    return paintAllHours(
      zones,
      hours,
      () => hourRef.current,
      (images) => setPainted({ zones, images }),
    );
  }, [zones, hours]);

  // One layer per painted hour, kept while the Heatmap stays the same.
  const images = painted && painted.zones === zones ? painted.images : null;
  const { base, baseOpacity, over, overOpacity } = crossFade(hour, Math.max(0, hours - 1));
  const fade = useFadeIn(fadeIn && images !== null);
  // The dock's Risk zones toggle: hidden zones keep their painted hours.
  const shown = useRiskZonesToggle((s) => s.shown);
  return useMemo(() => {
    if (!zones || !images || fade <= 0 || !shown) return NO_LAYERS;
    // In hour order, so the next hour (base + 1) draws on top of the shown one.
    const layers: Layer[] = [];
    images.forEach((image, h) => {
      if (!image) return;
      const showOver = h === over && h !== base && overOpacity > 0;
      layers.push(
        new BitmapLayer({
          id: `heatmap-hour-${h}`,
          image,
          // The image rows are spaced in Web Mercator, so the default image coordinates
          // (linear between the projected corners) line it up with the map.
          bounds: zones.bounds,
          textureParameters: SMOOTH,
          visible: h === base || showOver,
          opacity: (showOver ? overOpacity : baseOpacity) * fade,
        }),
      );
    });
    return layers;
  }, [zones, images, base, baseOpacity, over, overOpacity, fade, shown]);
}
