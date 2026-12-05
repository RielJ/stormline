import type { ReactNode } from "react";
import { motion } from "motion/react";

import { EASES } from "@/shared/motion/easing";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { SURFACE_ENTER } from "@/features/reveal/reveal-sequences";
import { useSurfacesShown } from "@/features/reveal/reveal-store";

/** The side a surface slides in from: its own edge of the screen. */
export type SurfaceEdge = "top" | "right" | "bottom" | "left";

type RevealSurfaceProps = {
  /**
   * Its place in the entrance, from 0: the demo banner, the Trip card, the right card, the
   * timeline dock. Each enters 90 ms after the one before.
   */
  order: number;
  edge: SurfaceEdge;
  children: ReactNode;
  /**
   * `overlay` (default): a layer the size of the page, so the surface inside keeps its own
   * absolute position while this layer slides. `inline`: a plain block in the flow.
   */
  layout?: "overlay" | "inline";
  /** Overlay only: the surface inside takes pointer input (false: it decides itself). */
  interactive?: boolean;
  /** Overlay only: its stacking order among the page's layers, e.g. `z-20`. */
  className?: string;
};

function offsetOf(edge: SurfaceEdge, distance: number): { x: number; y: number } {
  switch (edge) {
    case "top":
      return { x: 0, y: -distance };
    case "bottom":
      return { x: 0, y: distance };
    case "left":
      return { x: -distance, y: 0 };
    case "right":
      return { x: distance, y: 0 };
    default: {
      const _exhaustive: never = edge;
      return _exhaustive;
    }
  }
}

/**
 * A result surface that enters with the Trip plan (spec: Reveal). It stays mounted but
 * hidden (`hidden`: not drawn, not announced, out of reach) while a planning action is waiting or revealing, and
 * shows on the surfaces-enter signal: sliding 24 px from its edge with a fade, `order` × 90 ms
 * after the signal. Reduced motion cross-fades it in. Outside a planning action (an empty
 * planner, a failure) it simply shows.
 */
export function RevealSurface({
  order,
  edge,
  children,
  layout = "overlay",
  interactive = true,
  className,
}: RevealSurfaceProps) {
  const shown = useSurfacesShown();
  const reducedMotion = usePrefersReducedMotion();
  const offset = reducedMotion ? { x: 0, y: 0 } : offsetOf(edge, SURFACE_ENTER.distancePx);
  const enter = reducedMotion
    ? { delay: 0, duration: SURFACE_ENTER.reduced.duration / 1000 }
    : {
        delay: (order * SURFACE_ENTER.staggerMs) / 1000,
        duration: SURFACE_ENTER.duration / 1000,
        ease: EASES[SURFACE_ENTER.ease].bezier,
      };

  return (
    <motion.div
      data-reveal-surface={order}
      hidden={!shown}
      className={cn(
        layout === "overlay" && "pointer-events-none absolute inset-0",
        layout === "overlay" && interactive && "*:pointer-events-auto",
        layout === "overlay" && className,
      )}
      // Already shown when it mounts (an empty planner): no entrance.
      initial={false}
      animate={
        shown
          ? { opacity: 1, x: 0, y: 0, transition: enter }
          : { ...offset, opacity: 0, transition: { duration: 0 } }
      }
    >
      {children}
    </motion.div>
  );
}
