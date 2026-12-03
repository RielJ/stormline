"""GET /api/heatmap/{plan_id} response (spec: API contract; ADR-0009)."""

from typing import Annotated

from pydantic import Field

from core.api_model import ResponseModel

# 0 Low, 1 Moderate, 2 High, 3 Severe, 4 No Travel (risk.schemas.RISK_SCORE); -1 Unknown.
RiskScore = Annotated[int, Field(ge=-1, le=4)]


class HeatmapCell(ResponseModel):
    """The centre of one Corridor cell."""

    lat: float
    lon: float


class HeatmapResponse(ResponseModel):
    bbox: tuple[float, float, float, float] = Field(
        description="[west, south, east, north]: outer edges of the outermost cells, degrees"
    )
    cell_deg: float = Field(
        description="Cell size in degrees: 0.25, larger (0.05 steps) when the Corridor "
        "would need more than 400 cells. Varies by Trip."
    )
    cells: list[HeatmapCell] = Field(
        description="Cell centres on a global grid, sorted south to north, then west to east; "
        "at most 400"
    )
    hours: list[int] = Field(
        description="Unix seconds of the 49 Slider hours: departure + h hours, h = 0..48"
    )
    risk: list[list[RiskScore]] = Field(
        description="risk[hour][cell]: 0 Low .. 4 No Travel, -1 Unknown"
    )
    provider: str = Field(description="Weather source, e.g. open-meteo or fixture")
