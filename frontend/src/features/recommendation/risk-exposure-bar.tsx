import type { RiskLevel, RouteSummary } from "@/shared/api/types";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { useUnits } from "@/shared/units/units-store";

type LevelMiles = RouteSummary["level_miles"];

/** Worst first, so the levels that decide the Ranking read first. */
const WORST_FIRST = [
  "no_travel",
  "severe",
  "high",
  "moderate",
  "low",
  "unknown",
] as const satisfies readonly RiskLevel[];

/** The level order along the bar: Low to No Travel, then Unknown at the end. */
const BAR_ORDER = [
  "low",
  "moderate",
  "high",
  "severe",
  "no_travel",
  "unknown",
] as const satisfies readonly RiskLevel[];

/**
 * A Route's length split by Risk level, each segment as wide as its share of the miles. The
 * Level miles list below it carries the numbers, so the bar is decoration for screen readers.
 */
export function RiskExposureBar({ levelMiles }: { levelMiles: LevelMiles }) {
  const total = BAR_ORDER.reduce((sum, level) => sum + levelMiles[level], 0);
  return (
    <div
      aria-hidden
      data-testid="risk-exposure-bar"
      className="flex h-2.5 w-full gap-px overflow-hidden rounded-full bg-muted"
    >
      {total > 0
        ? BAR_ORDER.map((level) =>
            levelMiles[level] > 0 ? (
              <div
                key={level}
                className="h-full first:rounded-l-full last:rounded-r-full"
                style={{
                  width: `${(levelMiles[level] / total) * 100}%`,
                  background: riskCssColor(level),
                }}
              />
            ) : null,
          )
        : null}
    </div>
  );
}

/** Exact miles for every Risk level, Unknown included, in the global Units. */
export function LevelMilesList({ levelMiles }: { levelMiles: LevelMiles }) {
  const units = useUnits();
  return (
    <ul aria-label="Level miles" className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
      {WORST_FIRST.map((level) => {
        const { icon: Icon, label } = RISK_STYLES[level];
        const mi = levelMiles[level];
        return (
          <li
            key={level}
            className="flex items-center justify-between gap-2 data-empty:text-muted-foreground"
            data-empty={mi === 0 || undefined}
          >
            <span className="flex items-center gap-1">
              <Icon aria-hidden className="size-3.5" style={{ color: riskCssColor(level) }} />
              {label}
            </span>
            <span className="tabular-nums">{units.levelDistance(mi)}</span>
          </li>
        );
      })}
    </ul>
  );
}
