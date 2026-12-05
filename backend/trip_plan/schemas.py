"""POST /api/plan request and response (spec: API contract)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from checkpoints.schemas import Checkpoint
from core.api_model import ResponseModel
from ranking.schemas import Recommendation, RouteSummary
from rest_stops.schemas import RestStopOut
from routing.schemas import LonLat, ProfilePoint

IntervalMi = Literal[10, 25, 50]


class Place(BaseModel):
    label: str
    lat: float
    lon: float


class PlanRequest(BaseModel):
    """A Trip plus Sampling interval and Hours of Service switch."""

    origin: Place
    destination: Place
    departure_local: datetime = Field(
        description="Departure time in the origin's local time, without offset "
        "(e.g. 2026-12-04T08:00). An offset, if given, is respected."
    )
    load_lb: float = Field(description="Load weight in pounds (validated 0-45,000)")
    interval_mi: IntervalMi = 25
    hos: bool = True
    hos_driven_h: float = Field(
        default=0,
        description="Hours already driven in the current shift (0-11); 0 is a rested driver",
    )
    hos_since_break_h: float = Field(
        default=0,
        description="Hours driven since the last 30-min Break (0-8, at most hos_driven_h)",
    )


class PlanRoute(ResponseModel):
    id: str
    polyline: list[LonLat] = Field(description="[[lon, lat], ...]")
    distance_mi: float
    drive_time_s: float
    total_time_s: float = Field(description="Drive time plus Rest stops")
    eta_utc: datetime = Field(description="Arrival at the destination")
    summary: RouteSummary
    rest_stops: list[RestStopOut]
    checkpoints: list[Checkpoint]
    profile: list[ProfilePoint] = Field(
        description="Distance-to-drive-time profile for the Truck marker (Rest stops excluded)"
    )


class ForecastMeta(ResponseModel):
    """Where a Trip plan's weather came from and how old it is (spec: Heatmap and forecast
    source). The client never computes staleness: it compares the current time with
    `stale_at`."""

    planned_at: datetime = Field(description="When this Trip plan was built (UTC)")
    providers: list[str] = Field(
        description="Display names of the providers that supplied at least one Checkpoint "
        'forecast, in a fixed order: "NWS", "Open-Meteo", "Fixture". Empty when none did.'
    )
    updated_at: datetime | None = Field(
        description="The oldest update time among the forecasts used: NWS's issue time, "
        "or when this backend fetched an Open-Meteo or fixture forecast. Null when no "
        "Checkpoint has forecast data."
    )
    stale_at: datetime | None = Field(
        description="updated_at plus the backend's stale threshold; null with updated_at"
    )
    coverage: float = Field(
        ge=0,
        le=1,
        description="Share of Checkpoints, across every Route, whose Risk level is known",
    )
    replay: bool = Field(
        description="True when the Departure time had passed when this plan was made; past "
        "hours show model analysis, not a forecast"
    )


class PlanResponse(ResponseModel):
    plan_id: str = Field(description="Signed encoding of the request; rebuilds this plan")
    timezone: str = Field(description="IANA time zone of the origin")
    notice: str | None = None
    routes: list[PlanRoute] = Field(description="Ranked, best first")
    recommendation: Recommendation
    forecast: ForecastMeta
