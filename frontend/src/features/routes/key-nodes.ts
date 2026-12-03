// `node --test` may import this file: import values only from relative siblings with the
// `.ts` extension; `@/` is fine for `import type` (see playback-hour.test.ts).
import type { PlanRoute, RiskLevel } from "@/shared/api/types";

/** Where a key node sits on its Route. */
type KeyNodePlace = {
  /** When the truck reaches it, ISO 8601 UTC. */
  etaUtc: string;
  /** Miles from the origin along the Route. */
  mile: number;
};

/** A moment worth calling out on a Route: a Rest stop or a change of Risk level. */
export type KeyNode =
  | (KeyNodePlace & { kind: "break" })
  | (KeyNodePlace & { kind: "off_duty" })
  | (KeyNodePlace & { kind: "level_change"; from: RiskLevel; to: RiskLevel });

/**
 * STUB, filled by ticket 18: the Breaks, Off-duty periods and Risk level changes along a
 * Route, in order of ETA. Returns none until then.
 */
export function keyNodes(_route: PlanRoute): KeyNode[] {
  return [];
}
