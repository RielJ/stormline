import { cubicBezier } from "motion/react";

/** The four control points of a CSS `cubic-bezier()`, in its argument order. */
export type Bezier = readonly [x1: number, y1: number, x2: number, y2: number];

/**
 * One ease in three forms built from the same four numbers, so CSS, `motion/react` and the
 * map (MapLibre camera options, deck.gl `transitions`) all move on the same curve.
 */
export type Ease = {
  /** The CSS custom property in `app/index.css`, such as `"--ease-out"`. */
  cssVar: `--ease-${string}`;
  /** The `motion/react` cubic-bezier array (`transition={{ ease }}`). */
  bezier: Bezier;
  /** Eased progress for linear progress `t` in 0..1. */
  fn: (t: number) => number;
};

function ease(cssVar: Ease["cssVar"], bezier: Bezier): Ease {
  return { cssVar, bezier, fn: cubicBezier(...bezier) };
}

/**
 * Every ease the app uses (spec: Shared motion rules). `out` is for entrances and exits,
 * `inOut` for movement and morphs on screen, `drawer` for sheets and the dock. There is no
 * ease-in: UI never uses it.
 */
export const EASES = {
  out: ease("--ease-out", [0.23, 1, 0.32, 1]),
  inOut: ease("--ease-in-out", [0.77, 0, 0.175, 1]),
  drawer: ease("--ease-drawer", [0.32, 0.72, 0, 1]),
} as const satisfies Record<string, Ease>;

export type EaseName = keyof typeof EASES;

/** The ease as a CSS value, `var(--ease-out)`, for inline `transition` styles. */
export function cssEase(name: EaseName): string {
  return `var(${EASES[name].cssVar})`;
}
