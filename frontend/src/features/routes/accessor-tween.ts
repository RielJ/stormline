/**
 * Accessor interpolation for deck.gl restyles and fades on Routes and Checkpoints.
 *
 * deck.gl `transitions` are not used for these layers (tree decision, a C7 clarification):
 * on the interleaved overlay they draw broken path segments, the layer stops drawing when
 * they are switched off, and they run on `Date.now()`, which the E2E suite pins, so they
 * freeze under full motion. Instead a restyle takes its progress from 00a's sequence
 * controller (eased with `EASES`) and mixes each accessor's start and end values with these
 * helpers. Only accessor results change per frame, through `updateTriggers`; layer `data`
 * is never rebuilt for a frame.
 *
 * Reduced motion, a skip and a cancel jump the controller to its end (`skipToEnd`), so the
 * mixed value is exactly the end value.
 */

export type Rgba = readonly [r: number, g: number, b: number, a: number];

function clamp01(t: number): number {
  return Math.min(1, Math.max(0, t));
}

/** `from` at 0, `to` at 1, a straight line between; `t` outside [0, 1] is clamped. */
export function mixNumber({ from, to, t }: { from: number; to: number; t: number }): number {
  const k = clamp01(t);
  if (k === 0) return from;
  if (k === 1) return to;
  return from + (to - from) * k;
}

/** Mixes two RGBA colours channel by channel; the result is rounded to whole channels. */
export function mixRgba({ from, to, t }: { from: Rgba; to: Rgba; t: number }): Rgba {
  const k = clamp01(t);
  if (k === 0) return from;
  if (k === 1) return to;
  return [
    Math.round(from[0] + (to[0] - from[0]) * k),
    Math.round(from[1] + (to[1] - from[1]) * k),
    Math.round(from[2] + (to[2] - from[2]) * k),
    Math.round(from[3] + (to[3] - from[3]) * k),
  ];
}

/** The colour with its alpha scaled by `t`: transparent at 0, unchanged at 1. */
export function fadeRgba({ color, t }: { color: Rgba; t: number }): Rgba {
  const k = clamp01(t);
  if (k === 1) return color;
  return [color[0], color[1], color[2], Math.round(color[3] * k)];
}

/**
 * The local progress of one item in a staggered step: items start in `share` order (0 to 1)
 * and each takes `span` of the step, so every item reaches 1 when the step does.
 */
export function staggeredProgress({
  progress,
  share,
  span,
}: {
  progress: number;
  share: number;
  span: number;
}): number {
  if (span >= 1) return clamp01(progress);
  if (progress >= 1) return 1;
  const start = clamp01(share) * (1 - span);
  return clamp01((progress - start) / span);
}
