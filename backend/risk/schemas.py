"""Risk shapes (ADR-0003, ADR-0005)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict

RiskLevel = Literal["low", "moderate", "high", "severe", "no_travel"]
CheckpointRiskLevel = Literal["low", "moderate", "high", "severe", "no_travel", "unknown"]
Condition = Literal["wind", "rain", "snow"]

# Load rules (ADR-0005), named by the band and the load they apply to:
# - "wind_35_over_40000_lb": Wind in [35, 45) with load over 40,000 lb -> Severe.
# - "wind_45_over_30000_lb": Wind in [45, 55) with load over 30,000 lb -> No Travel.
LoadRuleId = Literal["wind_35_over_40000_lb", "wind_45_over_30000_lb"]

RISK_SCORE: dict[RiskLevel, int] = {
    "low": 0,
    "moderate": 1,
    "high": 2,
    "severe": 3,
    "no_travel": 4,
}


class ConditionLevels(BaseModel):
    model_config = ConfigDict(frozen=True)

    wind: RiskLevel
    rain: RiskLevel
    snow: RiskLevel


class Grade(BaseModel):
    """The Risk rules' answer for one Checkpoint."""

    model_config = ConfigDict(frozen=True)

    risk_level: RiskLevel
    levels: ConditionLevels
    deciding_condition: Condition
    load_rule: LoadRuleId | None = None
