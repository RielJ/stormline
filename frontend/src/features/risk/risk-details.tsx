import type { Checkpoint, RiskLevel } from "@/shared/api/types";
import { cn } from "@/shared/lib/utils";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";

type Condition = NonNullable<Checkpoint["deciding_condition"]>;
type LoadRuleId = NonNullable<Checkpoint["load_rule"]>;

const CONDITION_LABELS = {
  wind: "Wind",
  rain: "Rain",
  snow: "Snow",
} as const satisfies Record<Condition, string>;

const LOAD_RULE_TEXT = {
  wind_35_over_40000_lb: "Wind 35–45 mph with a load over 40,000 lb raises Wind to Severe.",
  wind_45_over_30000_lb: "Wind 45–55 mph with a load over 30,000 lb raises Wind to No Travel.",
} as const satisfies Record<LoadRuleId, string>;

const mph = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
// Enough digits that an edge value such as 0.0999 never reads as the next band's 0.10.
const rainIn = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const snowIn = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});

function LevelText({ level }: { level: RiskLevel }) {
  const { icon: Icon, label } = RISK_STYLES[level];
  return (
    <span className="flex items-center gap-1">
      <Icon aria-hidden className="size-3.5" style={{ color: riskCssColor(level) }} />
      {label}
    </span>
  );
}

type Row = { condition: Condition; value: string; level: RiskLevel };

/**
 * Explains a Checkpoint's grade: raw Wind, Rain, Snow and Gust, each Condition's level, the
 * Deciding condition and the Load rule that fired. Unknown Checkpoints say why.
 */
export function RiskDetails({ checkpoint }: { checkpoint: Checkpoint }) {
  const { levels, wind_mph, rain_in, snow_in, gust_mph, deciding_condition, load_rule } =
    checkpoint;

  if (!levels || wind_mph === null || rain_in === null || snow_in === null) {
    return (
      <p className="text-xs text-muted-foreground">
        No forecast covers this ETA, so it has no Risk level.
      </p>
    );
  }

  const rows: Row[] = [
    { condition: "wind", value: `${mph.format(wind_mph)} mph`, level: levels.wind },
    { condition: "rain", value: `${rainIn.format(rain_in)} in/hr`, level: levels.rain },
    { condition: "snow", value: `${snowIn.format(snow_in)} in/hr`, level: levels.snow },
  ];

  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <table className="w-full text-left text-xs">
        <caption className="sr-only">Forecast at the ETA and the level of each Condition</caption>
        <tbody>
          {rows.map((row) => {
            const deciding = row.condition === deciding_condition;
            return (
              <tr key={row.condition} className={cn(deciding && "font-medium")}>
                <th scope="row" className="py-0.5 pr-2 font-normal text-muted-foreground">
                  {CONDITION_LABELS[row.condition]}
                </th>
                <td className="py-0.5 pr-2 tabular-nums">{row.value}</td>
                <td className="py-0.5">
                  <span className="flex items-center gap-1">
                    <LevelText level={row.level} />
                    {row.condition === "wind" && load_rule ? (
                      <span className="font-normal text-muted-foreground">by load</span>
                    ) : null}
                  </span>
                </td>
              </tr>
            );
          })}
          <tr>
            <th scope="row" className="py-0.5 pr-2 font-normal text-muted-foreground">
              Gust
            </th>
            <td className="py-0.5 pr-2 tabular-nums">
              {gust_mph === null ? "—" : `${mph.format(gust_mph)} mph`}
            </td>
            <td className="py-0.5 text-muted-foreground">info only</td>
          </tr>
        </tbody>
      </table>
      {deciding_condition ? (
        <p className="text-xs">
          <span className="text-muted-foreground">Deciding condition: </span>
          {CONDITION_LABELS[deciding_condition]}
        </p>
      ) : null}
      {load_rule ? (
        <p className="text-xs">
          <span className="text-muted-foreground">Load rule: </span>
          {LOAD_RULE_TEXT[load_rule]}
        </p>
      ) : null}
    </div>
  );
}
