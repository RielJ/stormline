// Pure route-lane geometry for the dock (v6 `laneHTML`, `axisHTML`). `node --test` imports
// this file (lane-pieces.test.ts): import values only from relative siblings with `.ts`;
// `@/` only for types.
import type { RiskLevel } from "@/shared/api/types";

/** The timeline's last hour (the slider's end). */
export const LANE_HOURS = 48;

export type HourSpan = { h0: number; h1: number };
export type LanePiece = HourSpan & { level: RiskLevel };
type TimedLevel = { etaH: number; level: RiskLevel };
type Rest = { startH: number; endH: number };

const EPS = 1e-6;

/** The hours the truck drives: 0 to `totalH` minus every Rest stop (ordered). */
export function driveSpans(rests: readonly Rest[], totalH: number): HourSpan[] {
  const spans: HourSpan[] = [];
  let h = 0;
  for (const rest of rests) {
    if (rest.startH > h) spans.push({ h0: h, h1: rest.startH });
    h = Math.max(h, rest.endH);
  }
  if (totalH > h) spans.push({ h0: h, h1: totalH });
  return spans;
}

/**
 * The lane's coloured pieces: each Checkpoint owns the driving hours halfway to its
 * neighbours; touching pieces of one level merge. Rest stops stay gaps. Clipped to 48 h.
 */
export function lanePieces(
  checkpoints: readonly TimedLevel[],
  rests: readonly Rest[],
  totalH: number,
): LanePiece[] {
  const drives = driveSpans(rests, totalH);
  const pieces: LanePiece[] = [];
  checkpoints.forEach((cp, i) => {
    const prev = checkpoints[i - 1];
    const next = checkpoints[i + 1];
    const a = prev ? (prev.etaH + cp.etaH) / 2 : 0;
    const b = next ? (cp.etaH + next.etaH) / 2 : totalH;
    for (const d of drives) {
      const x0 = Math.max(a, d.h0);
      const x1 = Math.min(b, d.h1);
      if (x1 <= x0) continue;
      const last = pieces.at(-1);
      if (last && last.level === cp.level && Math.abs(last.h1 - x0) < EPS) last.h1 = x1;
      else pieces.push({ level: cp.level, h0: x0, h1: x1 });
    }
  });
  return pieces
    .filter((p) => p.h0 < LANE_HOURS)
    .map((p) => ({ ...p, h1: Math.min(LANE_HOURS, p.h1) }));
}

/** Night (18:00 to 06:00 local) as timeline hours, for a departure at local hour `l0`. */
export function nightSpans(l0: number): HourSpan[] {
  const spans: HourSpan[] = [];
  const day0 = Math.floor(l0 / 24);
  for (let d = day0 - 1; d <= day0 + 3; d++) {
    const a = d * 24 + 18 - l0;
    const b = a + 12;
    if (b > 0 && a < LANE_HOURS) spans.push({ h0: Math.max(0, a), h1: Math.min(LANE_HOURS, b) });
  }
  return spans;
}

/** Timeline hours of each local midnight after a departure at local hour `l0`. */
export function midnights(l0: number): number[] {
  const out: number[] = [];
  for (let t = Math.ceil(l0 / 24) * 24; t - l0 < LANE_HOURS; t += 24)
    if (t - l0 > 0) out.push(t - l0);
  return out;
}

export type HourTick = { h: number; major: boolean; label: boolean };

/** A tick each hour 0..48; every 6th is major and labelled unless a midnight is near. */
export function hourTicks(mids: readonly number[]): HourTick[] {
  const ticks: HourTick[] = [];
  for (let h = 0; h <= LANE_HOURS; h++) {
    const major = h % 6 === 0;
    ticks.push({ h, major, label: major && !mids.some((m) => Math.abs(m - h) < 2.5) });
  }
  return ticks;
}

/** Percent across the timeline for hour `h`. */
export function pct(h: number): number {
  return (Math.max(0, Math.min(LANE_HOURS, h)) / LANE_HOURS) * 100;
}
