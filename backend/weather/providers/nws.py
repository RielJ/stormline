"""Live NWS (`api.weather.gov`) WeatherProvider: the Checkpoint fallback (ADR-0002).

Used only for Checkpoints, and only after Open-Meteo has given up (see
`weather.providers.failover` and `weather.forecast`). Never for the Heatmap.

One `hourly()` call:

1. Rounds every point to 4 decimals (the most `/points` accepts) and drops duplicates.
2. Maps each point to its forecast grid cell with `GET /points/{lat},{lon}`. The mapping
   is cached for `point_ttl_s` (7 days: a point's grid cell does not change). A 404 means
   NWS does not cover the point (Canada, open water); that answer is cached for a day and
   the point gets None (Unknown).
3. Fetches each grid cell once, however many points share it, with
   `GET /gridpoints/{office}/{x},{y}`, and parses it (`weather.nws_parse`). The parsed
   series is cached for `grid_ttl_s` (1 hour, like Open-Meteo's hours). Its `updated_at`
   is the gridpoint's `updateTime` (when NWS issued it), or the fetch time when the
   response has none; it is cached with the series, so a cache hit keeps the real age.
4. Any other failure (an HTTP error, a timeout, a body the app cannot read) gives None for
   the points it affects, not an error for the whole call: NWS is the last source, so what
   it cannot answer becomes Unknown. Nothing is retried.

Every request sends the identifying User-Agent NWS asks for. `core.http` caps concurrent
requests at `PROVIDER_CONCURRENCY["nws"]` (4) with an asyncio.Semaphore and logs provider
`nws`, latency, status and the plan_id per request; one more `status=cached` line is logged
when any point or grid cell came from the cache.
"""

import asyncio
import logging
import time
from datetime import UTC, datetime
from typing import Any

import httpx
from django.conf import settings

from core import cache
from core.http import ProviderHttp, log_provider_call
from routing.schemas import LatLon
from weather.nws_parse import GridCell, NwsParseError, parse_gridpoints, parse_point
from weather.schemas import HourlySeries

DEFAULT_BASE_URL = "https://api.weather.gov"
# The default for settings.NWS_USER_AGENT.
USER_AGENT = "(spotter-truck-routing, https://github.com/RielJ/spotter-truck-routing)"
HTTP_PROVIDER = "nws"
POINT_DECIMALS = 4
POINT_TTL_S = 7 * 24 * 3600
NOT_COVERED_TTL_S = 24 * 3600
GRID_TTL_S = 3600
POINT_NAMESPACE = "nws-point"
# v2: entries carry `updated_at`. Older entries (without it) are never read.
GRID_NAMESPACE = "nws-grid-v2"

PointKey = tuple[float, float]

logger = logging.getLogger("providers")


def point_key(point: LatLon) -> PointKey:
    """The point as sent to `/points`. `+ 0.0` turns -0.0 into 0.0."""
    return (round(point.lat, POINT_DECIMALS) + 0.0, round(point.lon, POINT_DECIMALS) + 0.0)


class NwsWeatherProvider:
    name = "nws"

    def __init__(
        self,
        base_url: str = DEFAULT_BASE_URL,
        transport: httpx.AsyncBaseTransport | None = None,
        *,
        user_agent: str | None = None,
        point_ttl_s: int = POINT_TTL_S,
        grid_ttl_s: int = GRID_TTL_S,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        # settings.NWS_USER_AGENT (env NWS_USER_AGENT) defaults to USER_AGENT.
        self.user_agent = user_agent or getattr(settings, "NWS_USER_AGENT", USER_AGENT)
        self.point_ttl_s = point_ttl_s
        self.grid_ttl_s = grid_ttl_s
        self.http = ProviderHttp(HTTP_PROVIDER, transport=transport)

    async def hourly(
        self,
        points: list[LatLon],
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> list[HourlySeries | None]:
        """The whole NWS forecast for each point (about 7 days; the window is not needed,
        `conditions_at` reads the hours it wants)."""
        if not points:
            return []
        keys = [point_key(p) for p in points]
        started = time.perf_counter()
        cells, cells_cached = await self._cells(list(dict.fromkeys(keys)))
        grids = list(dict.fromkeys(c for c in cells.values() if c is not None))
        series, grids_cached = await self._forecasts(grids)
        if cells_cached or grids_cached:
            log_provider_call(
                HTTP_PROVIDER,
                status="cached",
                latency_ms=(time.perf_counter() - started) * 1000,
                cache_hit=True,
                detail=f"points={cells_cached}/{len(cells)} grids={grids_cached}/{len(grids)}",
            )
        out: list[HourlySeries | None] = []
        for key in keys:
            cell = cells[key]
            out.append(series[cell] if cell is not None else None)
        return out

    # ------------------------------------------------------------ point -> grid cell

    async def _cells(self, keys: list[PointKey]) -> tuple[dict[PointKey, GridCell | None], int]:
        """Each point's grid cell (None where NWS has none), and how many were cached."""
        cache_keys = {k: cache.cache_key(POINT_NAMESPACE, *k) for k in keys}
        found = await cache.get_many(list(cache_keys.values()))
        out: dict[PointKey, GridCell | None] = {}
        missing: list[PointKey] = []
        for key in keys:
            entry = found.get(cache_keys[key])
            if entry is None:
                missing.append(key)
            else:
                out[key] = _cell_from_cache(entry)
        fetched = await asyncio.gather(*(self._fetch_cell(k) for k in missing))
        to_cache: dict[str, Any] = {}
        not_covered: dict[str, Any] = {}
        for key, (cell, covered) in zip(missing, fetched, strict=True):
            out[key] = cell
            if cell is not None:
                to_cache[cache_keys[key]] = {"office": cell.office, "x": cell.x, "y": cell.y}
            elif not covered:
                not_covered[cache_keys[key]] = {"office": None}
        await cache.set_many(to_cache, self.point_ttl_s)
        await cache.set_many(not_covered, NOT_COVERED_TTL_S)
        return out, len(keys) - len(missing)

    async def _fetch_cell(self, key: PointKey) -> tuple[GridCell | None, bool]:
        """(cell, covered): covered is False only for NWS's 404 (no data for the point)."""
        lat, lon = key
        body = await self._get(f"/points/{lat},{lon}", not_found_ok=True)
        if body is _NOT_COVERED:
            return None, False
        if body is None:
            return None, True
        try:
            return parse_point(body), True
        except NwsParseError as exc:
            logger.warning("provider=nws could not read /points/%s,%s: %s", lat, lon, exc)
            return None, True

    # ------------------------------------------------------------ grid forecasts

    async def _forecasts(
        self, cells: list[GridCell]
    ) -> tuple[dict[GridCell, HourlySeries | None], int]:
        cache_keys = {c: cache.cache_key(GRID_NAMESPACE, c.office, c.x, c.y) for c in cells}
        found = await cache.get_many(list(cache_keys.values()))
        out: dict[GridCell, HourlySeries | None] = {}
        missing: list[GridCell] = []
        for cell in cells:
            entry = found.get(cache_keys[cell])
            if entry is None:
                missing.append(cell)
            else:
                out[cell] = HourlySeries.model_validate(entry)
        fetched = await asyncio.gather(*(self._fetch_grid(c) for c in missing))
        to_cache: dict[str, Any] = {}
        for cell, series in zip(missing, fetched, strict=True):
            out[cell] = series
            if series is not None:
                to_cache[cache_keys[cell]] = series.model_dump(mode="json")
        await cache.set_many(to_cache, self.grid_ttl_s)
        return out, len(cells) - len(missing)

    async def _fetch_grid(self, cell: GridCell) -> HourlySeries | None:
        body = await self._get(cell.path)
        if body is None or body is _NOT_COVERED:
            return None
        fetched_at = datetime.now(UTC)
        try:
            series = parse_gridpoints(body)
        except NwsParseError as exc:
            logger.warning("provider=nws could not read %s: %s", cell.path, exc)
            return None
        if series.updated_at is None:
            return series.model_copy(update={"updated_at": fetched_at})
        return series

    # ------------------------------------------------------------ HTTP

    async def _get(self, path: str, *, not_found_ok: bool = False) -> object:
        """The JSON body of a 200; `_NOT_COVERED` for a 404 when `not_found_ok`; else None."""
        try:
            response = await self.http.get(
                f"{self.base_url}{path}",
                headers={"User-Agent": self.user_agent, "Accept": "application/geo+json"},
            )
        except httpx.HTTPError as exc:
            logger.warning("provider=nws GET %s failed: %s", path, exc)
            return None
        if response.status_code == httpx.codes.NOT_FOUND and not_found_ok:
            return _NOT_COVERED
        if response.status_code != httpx.codes.OK:
            return None
        try:
            body: object = response.json()
        except ValueError:
            logger.warning("provider=nws GET %s returned a body that is not JSON", path)
            return None
        return body


_NOT_COVERED = object()
"""Sentinel: NWS answered 404, it has no data for the point."""


def _cell_from_cache(entry: Any) -> GridCell | None:
    if not isinstance(entry, dict) or entry.get("office") is None:
        return None
    return GridCell(office=entry["office"], x=entry["x"], y=entry["y"])
