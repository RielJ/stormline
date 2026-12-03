"""GET /api/heatmap/{plan_id}."""

from django.http import HttpRequest
from ninja import Router

from core.errors import ApiError, ErrorOut
from geocoding.rate_limit import check_rate_limit, client_ip
from heatmap.schemas import HeatmapResponse
from heatmap.service import build_heatmap

router = Router(tags=["heatmap"])

RATE_LIMITED = "Too many Heatmap requests from this address. Wait a minute and try again."


@router.get(
    "/{plan_id}",
    response={200: HeatmapResponse, 400: ErrorOut, 429: ErrorOut, 502: ErrorOut},
    operation_id="getHeatmap",
    summary="Risk level of every Corridor cell for the 49 Slider hours",
)
async def heatmap(request: HttpRequest, plan_id: str) -> HeatmapResponse:
    # The same per-IP limit as /api/geocode, counted separately: each uncached Heatmap
    # spends up to 400 weather calls.
    try:
        await check_rate_limit(client_ip(request), scope="heatmap")
    except ApiError as exc:
        raise ApiError(429, "rate_limited", RATE_LIMITED) from exc
    return await build_heatmap(plan_id)
