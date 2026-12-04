import type { RiskLevel, RouteSummary as RouteSummaryData } from "@/shared/api/types";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { formatAvgRisk } from "@/features/routes/route-format";
import { useUnits } from "@/shared/units/units-store";

const UnknownIcon = RISK_STYLES.unknown.icon;

/** Worst first, so the levels that decide the Ranking read first. */
const LEVELS = [
  "no_travel",
  "severe",
  "high",
  "moderate",
  "low",
  "unknown",
] as const satisfies readonly RiskLevel[];

/** A bar of the Route's length split by Risk level; the list below carries the numbers. */
function LevelBar({ summary }: { summary: RouteSummaryData }) {
  const total = LEVELS.reduce((sum, level) => sum + summary.level_miles[level], 0);
  if (total <= 0) return null;
  return (
    <div aria-hidden className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
      {LEVELS.toReversed().map((level) => {
        const mi = summary.level_miles[level];
        if (mi <= 0) return null;
        return (
          <div
            key={level}
            className="h-full"
            style={{ width: `${(mi / total) * 100}%`, backgroundColor: riskCssColor(level) }}
          />
        );
      })}
    </div>
  );
}

/**
 * A Route's summary: Level miles for every Risk level including Unknown, Average risk, a
 * warning with the miles that have no forecast, and a note when too many miles are Unknown
 * for it to be recommended.
 */
export function RouteSummary({ summary }: { summary: RouteSummaryData }) {
  const unknownMi = summary.level_miles.unknown;
  const units = useUnits();
  return (
    <div className="flex flex-col gap-2">
      <LevelBar summary={summary} />
      <ul aria-label="Level miles" className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
        {LEVELS.map((level) => {
          const { icon: Icon, label } = RISK_STYLES[level];
          const mi = summary.level_miles[level];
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
      <p className="text-xs">
        <span className="text-muted-foreground">Average risk </span>
        <span className="font-medium tabular-nums">{formatAvgRisk(summary.avg_risk)}</span>
        <span className="text-muted-foreground"> of 4</span>
      </p>
      {unknownMi > 0 ? (
        <p className="flex items-center gap-1 text-xs" data-testid="unknown-miles">
          <UnknownIcon
            aria-hidden
            className="size-3.5"
            style={{ color: riskCssColor("unknown") }}
          />
          {units.withoutForecast(unknownMi)}
        </p>
      ) : null}
      {summary.eligible ? null : (
        <p className="text-xs text-muted-foreground">
          Not eligible to be recommended: more than 20% of its miles have no forecast.
        </p>
      )}
    </div>
  );
}
