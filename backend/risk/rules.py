"""Risk rules (pure; ADR-0003, ADR-0004, ADR-0005).

`grade(values, load_lb)` grades one Checkpoint:

1. Each Condition gets its band level. Every band includes its lower edge. Severe also
   includes its upper edge for Rain (1.00 in/hr) and Snow (3.0 in/hr), so No Travel starts
   strictly above them. Wind No Travel starts at 55 mph (ADR-0003).
2. The Load rules may raise the Wind level, comparing the Load weight, never the Gross
   vehicle weight. They never lower a level (ADR-0005).
3. The Risk level is the worst Condition level; combinations never raise it further. The
   Condition that set it is the Deciding condition; on a tie the first of Wind, Rain, Snow
   wins (ADR-0004).

Gust is information only and never grades.
"""

from typing import Final

from risk.schemas import (
    RISK_SCORE,
    Condition,
    ConditionLevels,
    Grade,
    LoadRuleId,
    RiskLevel,
)
from weather.schemas import ConditionValues

# Lower edges, inclusive: (edge, level), from the highest band down.
_WIND_BANDS: Final[tuple[tuple[float, RiskLevel], ...]] = (
    (55.0, "no_travel"),
    (45.0, "severe"),
    (35.0, "high"),
    (25.0, "moderate"),
)
_RAIN_BANDS: Final[tuple[tuple[float, RiskLevel], ...]] = (
    (0.50, "severe"),
    (0.25, "high"),
    (0.10, "moderate"),
)
_SNOW_BANDS: Final[tuple[tuple[float, RiskLevel], ...]] = (
    (2.0, "severe"),
    (1.0, "high"),
    (0.5, "moderate"),
)
# Severe includes its upper edge for Rain and Snow; No Travel is strictly above it.
_RAIN_NO_TRAVEL_ABOVE: Final = 1.00
_SNOW_NO_TRAVEL_ABOVE: Final = 3.0

# Load rules (ADR-0005): (Wind level they apply to, load the Load weight must exceed,
# raised level, id).
_LOAD_RULES: Final[tuple[tuple[RiskLevel, float, RiskLevel, LoadRuleId], ...]] = (
    ("high", 40_000.0, "severe", "wind_35_over_40000_lb"),
    ("severe", 30_000.0, "no_travel", "wind_45_over_30000_lb"),
)

# Tie order for the Deciding condition.
_CONDITIONS: Final[tuple[Condition, ...]] = ("wind", "rain", "snow")


def _band(value: float, bands: tuple[tuple[float, RiskLevel], ...]) -> RiskLevel:
    for edge, level in bands:
        if value >= edge:
            return level
    return "low"


def wind_level(wind_mph: float) -> RiskLevel:
    """Wind band level before any Load rule."""
    return _band(wind_mph, _WIND_BANDS)


def rain_level(rain_in: float) -> RiskLevel:
    if rain_in > _RAIN_NO_TRAVEL_ABOVE:
        return "no_travel"
    return _band(rain_in, _RAIN_BANDS)


def snow_level(snow_in: float) -> RiskLevel:
    if snow_in > _SNOW_NO_TRAVEL_ABOVE:
        return "no_travel"
    return _band(snow_in, _SNOW_BANDS)


def apply_load_rules(wind: RiskLevel, load_lb: float) -> tuple[RiskLevel, LoadRuleId | None]:
    """The Wind level after the Load rules, and the rule that fired (if any).

    A rule fires only when it raises the level, so it can never lower one.
    """
    for applies_to, over_lb, raised, rule_id in _LOAD_RULES:
        if wind == applies_to and load_lb > over_lb and RISK_SCORE[raised] > RISK_SCORE[wind]:
            return raised, rule_id
    return wind, None


def grade(values: ConditionValues, load_lb: float) -> Grade:
    wind, load_rule = apply_load_rules(wind_level(values.wind_mph), load_lb)
    levels = ConditionLevels(
        wind=wind,
        rain=rain_level(values.rain_in),
        snow=snow_level(values.snow_in),
    )
    by_condition: dict[Condition, RiskLevel] = {
        "wind": levels.wind,
        "rain": levels.rain,
        "snow": levels.snow,
    }
    # max() keeps the first of equal keys, so ties go to Wind, then Rain, then Snow.
    deciding = max(_CONDITIONS, key=lambda c: RISK_SCORE[by_condition[c]])
    return Grade(
        risk_level=by_condition[deciding],
        levels=levels,
        deciding_condition=deciding,
        load_rule=load_rule,
    )
