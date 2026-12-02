"""Rest stop shapes (ADR-0007)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from core.api_model import ResponseModel
from routing.schemas import LonLat

RestKind = Literal["break", "off_duty"]


class RestStop(BaseModel):
    """Internal Rest stop: carries the Route distance where it starts."""

    model_config = ConfigDict(frozen=True)

    distance_mi: float
    position: LonLat
    start_utc: datetime
    end_utc: datetime
    kind: RestKind

    @property
    def duration_s(self) -> float:
        return (self.end_utc - self.start_utc).total_seconds()


class RestStopOut(ResponseModel):
    """API Rest stop."""

    position: LonLat = Field(description="[lon, lat]")
    start_utc: datetime
    end_utc: datetime
    kind: RestKind

    @classmethod
    def from_internal(cls, stop: RestStop) -> "RestStopOut":
        return cls(
            position=stop.position, start_utc=stop.start_utc, end_utc=stop.end_utc, kind=stop.kind
        )
