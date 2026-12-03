"""Heatmap service (ADR-0008, ADR-0009): a `plan_id` in, the Corridor grid and a Risk
level for every cell and every Slider hour out.

1. Decode the Trip inputs from the `plan_id` and rebuild its Routes (`trip_routes`), so
   any instance can answer, even one with an empty cache.
2. Lay the Corridor grid over the Routes (`heatmap.grid`).
3. Fetch each cell's hourly forecast from the primary weather source only, 100 cells per
   `hourly()` call. A call that fails leaves its cells Unknown (-1); only when every call
   fails is the answer HTTP 502 `provider_failed`.
4. Grade every cell at departure + h hours, h = 0..48, with the Checkpoints' forecast
   lookup, Risk rules and Load rules (`heatmap.risk_grid`).

A complete answer is cached for an hour (the weather cache's lifetime), keyed by the Trip
inputs that shape it, so a replayed or re-signed `plan_id` costs no weather quota.
"""

import asyncio
import logging
from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any

from core import cache, providers
from core.errors import ApiError
from core.http import plan_context
from heatmap.grid import Cell, corridor_grid
from heatmap.risk_grid import risk_grid, slider_times
from heatmap.schemas import HeatmapCell, HeatmapResponse
from routing.schemas import LatLon
from trip_plan.schemas import PlanRequest
from trip_plan.service import request_from_plan_id, trip_routes
from weather.providers.base import WeatherError, WeatherProvider
from weather.schemas import HourlySeries

logger = logging.getLogger("heatmap")

CACHE_NAMESPACE = "heatmap"
CACHE_TTL_S = 3600
BATCH_CELLS = 100
UNAVAILABLE = "Weather for the Heatmap is unavailable right now. Try again in a minute."


async def build_heatmap(plan_id: str) -> HeatmapResponse:
    req = request_from_plan_id(plan_id)
    with plan_context(plan_id):
        key = _cache_key(req)
        found = await cache.get_many([key])
        if key in found:
            return HeatmapResponse.model_validate(found[key])

        trip = await trip_routes(req)
        grid = corridor_grid([route.polyline for route in trip.routes])
        times = slider_times(trip.depart_utc)
        weather = providers.heatmap_weather_provider(req.scenario, trip.depart_utc)
        series, failed = await _cell_series(
            weather,
            grid.cells,
            start=times[0],
            end=times[-1] + timedelta(hours=1),
        )
        batches = -(-len(grid.cells) // BATCH_CELLS)
        if batches and failed == batches:
            raise ApiError(502, "provider_failed", UNAVAILABLE)

        response = HeatmapResponse(
            bbox=grid.bbox,
            cell_deg=grid.cell_deg,
            cells=[HeatmapCell(lat=c.lat, lon=c.lon) for c in grid.cells],
            hours=[int(t.timestamp()) for t in times],
            risk=risk_grid(series, times, req.load_lb),
            provider=next((s.provider for s in series if s is not None), weather.name),
        )
        logger.info(
            "heatmap cells=%d cell_deg=%s failed_batches=%d/%d plan_id=%s",
            len(grid.cells),
            grid.cell_deg,
            failed,
            batches,
            plan_id,
        )
        if not failed:
            await cache.set_many({key: response.model_dump(mode="json")}, CACHE_TTL_S)
        return response


def _cache_key(req: PlanRequest) -> str:
    """Only the inputs that change the Heatmap: not the Sampling interval or HOS switch."""
    parts: dict[str, Any] = req.model_dump(
        mode="json", include={"origin", "destination", "departure_local", "load_lb", "scenario"}
    )
    return cache.cache_key(CACHE_NAMESPACE, parts)


async def _cell_series(
    weather: WeatherProvider, cells: Sequence[Cell], *, start: datetime, end: datetime
) -> tuple[list[HourlySeries | None], int]:
    """Each cell's series (None where unknown) and how many batches failed."""
    points = [LatLon(lat=c.lat, lon=c.lon) for c in cells]
    batches = [points[i : i + BATCH_CELLS] for i in range(0, len(points), BATCH_CELLS)]
    results = await asyncio.gather(
        *(weather.hourly(batch, start_utc=start, end_utc=end) for batch in batches),
        return_exceptions=True,
    )
    series: list[HourlySeries | None] = []
    failed = 0
    for batch, result in zip(batches, results, strict=True):
        if isinstance(result, WeatherError):
            failed += 1
            series.extend([None] * len(batch))
        elif isinstance(result, BaseException):
            raise result
        else:
            series.extend(result)
    return series, failed
