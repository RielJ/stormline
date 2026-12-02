"""Ranking shapes (ADR-0006)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from core.api_model import ResponseModel
from risk.schemas import CheckpointRiskLevel

DecidingTier = Literal["no_travel_mi", "severe_mi", "high_mi", "avg_risk", "total_time"]


class LevelMiles(ResponseModel):
    """Owned miles at each Risk level, Unknown included."""

    low: float = 0.0
    moderate: float = 0.0
    high: float = 0.0
    severe: float = 0.0
    no_travel: float = 0.0
    unknown: float = 0.0


class RouteSummary(ResponseModel):
    level_miles: LevelMiles = Field(default_factory=LevelMiles)
    avg_risk: float | None = Field(
        default=None, description="Owned-mile weighted score 0-4 over known miles"
    )
    eligible: bool = Field(default=True, description="False when Unknown miles exceed 20%")


class RankingCheckpoint(BaseModel):
    model_config = ConfigDict(frozen=True)

    owned_mi: float
    risk_level: CheckpointRiskLevel


class RankingRoute(BaseModel):
    """What Ranking needs from one Route."""

    id: str
    total_time_s: float
    checkpoints: list[RankingCheckpoint]


class Recommendation(ResponseModel):
    route_id: str
    deciding_tier: DecidingTier | None = None
    why: list[str] = Field(default_factory=list)
    all_no_travel: bool = False


class RankingResult(BaseModel):
    order: list[str] = Field(description="Route ids, best first")
    summaries: dict[str, RouteSummary]
    recommendation: Recommendation
