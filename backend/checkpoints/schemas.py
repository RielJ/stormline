"""Checkpoint shapes: the placement (ticket 03) and the API checkpoint."""

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from core.api_model import ResponseModel
from risk.schemas import CheckpointRiskLevel, Condition, ConditionLevels, LoadRuleId
from routing.schemas import LonLat


class CheckpointPlacement(BaseModel):
    """Where a Checkpoint sits on a Route and the Owned miles of its Checkpoint segment."""

    model_config = ConfigDict(frozen=True)

    position: LonLat
    distance_mi: float
    owned_mi: float


class Checkpoint(ResponseModel):
    """API checkpoint. Weather fields are None and `risk_level` is "unknown" when no
    forecast covers its ETA."""

    position: LonLat = Field(description="[lon, lat]")
    distance_mi: float = Field(description="Route distance from the origin")
    eta_utc: datetime
    owned_mi: float
    wind_mph: float | None = None
    rain_in: float | None = Field(default=None, description="Rain + showers, in/hr")
    snow_in: float | None = Field(default=None, description="Snowfall depth, in/hr")
    gust_mph: float | None = Field(default=None, description="Information only")
    levels: ConditionLevels | None = None
    risk_level: CheckpointRiskLevel = "unknown"
    deciding_condition: Condition | None = None
    load_rule: LoadRuleId | None = None
