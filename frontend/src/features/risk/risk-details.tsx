import type { Checkpoint, RiskLevel } from "@/shared/api/types";
import { cn } from "@/shared/lib/utils";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { useUnits, type Units } from "@/shared/units/units-store";

type Condition = NonNullable<Checkpoint["deciding_condition"]>;
type LoadRuleId = NonNullable<Checkpoint["load_rule"]>;

const CONDITION_LABELS = {
  wind: "Wind",
  rain: "Rain",
  snow: "Snow",
} as const satisfies Record<Condition, string>;

/** Each Load rule's bands, from `risk/rules.py`: the Wind range and the load it must exceed. */
const LOAD_RULES = {
  wind_35_over_40000_lb: { fromMph: 35, toMph: 45, overLb: 40_000, raisesTo: "Severe" },
  wind_45_over_30000_lb: { fromMph: 45, toMph: 55, overLb: 30_000, raisesTo: "No Travel" },
} as const satisfies Record<
  LoadRuleId,
  { fromMph: number; toMph: number; overLb: number; raisesTo: string }
>;

/** "Wind 35–45 mph with a load over 40,000 lb raises Wind to Severe." in the user's units. */
function loadRuleText(id: LoadRuleId, units: Units): string {
  const rule = LOAD_RULES[id];
  return `Wind ${units.speedNumber(rule.fromMph)}–${units.speedNumber(rule.toMph)} ${units.speedUnit} with a load over ${units.weight(rule.overLb)} raises Wind to ${rule.raisesTo}.`;
}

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
  const units = useUnits();

  if (!levels || wind_mph === null || rain_in === null || snow_in === null) {
    return (
      <p className="text-xs text-muted-foreground">
        No forecast covers this ETA, so it has no Risk level.
      </p>
    );
  }

  const rows: Row[] = [
    { condition: "wind", value: units.speed(wind_mph, 1), level: levels.wind },
    { condition: "rain", value: units.precipRate(rain_in, "rain", true), level: levels.rain },
    { condition: "snow", value: units.precipRate(snow_in, "snow", true), level: levels.snow },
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
              {gust_mph === null ? "—" : units.speed(gust_mph, 1)}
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
          {loadRuleText(load_rule, units)}
        </p>
      ) : null}
    </div>
  );
}
