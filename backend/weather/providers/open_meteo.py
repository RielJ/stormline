"""Live Open-Meteo WeatherProvider (ADR-0002). The NWS fallback arrives with ticket 10.

One `hourly()` call:

1. Rounds every point to a 0.1° cell (about 11 km, finer than the forecast models' grid)
   and drops duplicate cells. Requests go out for the cell centre, so a cached hour never
   depends on which point first asked for its cell.
2. Reads each (cell, forecast hour) from the shared cache (`core.cache`: locmem, or Redis
   when REDIS_URL is set). The key is the provider, the rounded latitude and longitude and
   the forecast hour (its Unix time); entries expire after 1 hour. Each entry holds the
   hour's values and the time this backend fetched them (`{"at": unix_s, "v": [...]}`).
3. Fetches every cell that misses any hour of the window, `batch_size` cells per POST to
   `{base_url}/v1/forecast` with mph, inch and Unix-time parameters, and caches each hour
   with the fetch time.
   A series' `updated_at` is the oldest fetch time among its hours, so a cache hit reports
   the forecast's real age, not the time of the request.
   `core.http` caps concurrent requests at `PROVIDER_CONCURRENCY["open_meteo"]`.
4. Retries a POST on 429, 5xx or a failed connection after 0.5 s, 1 s and 2 s, then
   raises `WeatherError` (`weather.forecast` decides what that means for each use).
5. Rate limits (ticket 15). The free API limits each IP to 600 calls a minute, 5,000 an
   hour and 10,000 a day; its 429 names the limit in the body and sends no Retry-After.
   - An hourly or daily limit fails at once: no wait inside a request can outlast it.
   - A minutely limit, when `rate_limit_wait_s` is set (the Heatmap provider only, see
     `weather.forecast`), is waited out once: Retry-After if Open-Meteo ever sends one, else
     `rate_limit_wait_s` (60 s), capped at 65 s, plus 0-5 s of random jitter so batches
     that hit the same limit do not retry together. Then one more attempt; a second 429
     fails. The wait is an `asyncio.sleep` outside the `core.http` slot, so other requests
     keep going. Checkpoints keep the short backoff and then fall over to NWS, which keeps
     POST /api/plan within its 5 s target.
   Each 429 logs `reason=minutely|hourly|daily` on the `weather` logger.
   A failed batch is never cached, so its cells are asked for again on the next call.

Open-Meteo bills each location of a POST as at least one API call (see
`weather/tests/fixtures/open_meteo/README.md`), so batching saves round trips, not quota;
the cache is what keeps repeated Trips within the free limits.

Every call logs provider `open_meteo`, latency, status, cache hit and the plan_id: one
line per HTTP attempt (`core.http`) and one `status=cached` line when any cell came from
the cache.
"""

import asyncio
import contextlib
import logging
import random
import time
from collections.abc import Awaitable, Callable, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import httpx

from core import cache
from core.http import ProviderHttp, current_plan_id, log_provider_call
from routing.schemas import LatLon
from weather.open_meteo_parse import (
    HOURLY_VARIABLES,
    HourValues,
    OpenMeteoParseError,
    error_reason,
    hour_values,
    parse_forecast,
    series_from_hours,
)
from weather.providers.base import WeatherError
from weather.schemas import HourlySeries

logger = logging.getLogger("weather")

HTTP_PROVIDER = "open_meteo"
FORECAST_PATH = "/v1/forecast"
# v2: entries carry their fetch time. Older entries (values only) are never read.
CACHE_NAMESPACE = "weather-hour-v2"
CACHE_TTL_S = 3600
# 400 Heatmap cells go out as 4 POSTs; Open-Meteo accepts up to 1,000 locations per call.
BATCH_SIZE = 100
PROXY_TOKEN_HEADER = "X-Proxy-Token"
RETRY_DELAYS_S: tuple[float, ...] = (0.5, 1.0, 2.0)
# Waiting out a minutely 429 (Heatmap only): Open-Meteo resets its per-minute counts every
# 60 s; a Retry-After is honoured up to the cap; the jitter is drawn from [0, JITTER_S].
MINUTELY_WAIT_S = 60.0
MAX_RATE_LIMIT_WAIT_S = 65.0
JITTER_S = 5.0
CELL_DEG = 0.1
# Without a window, fetch the 49 hours the Heatmap slider covers.
DEFAULT_WINDOW = timedelta(hours=48)
# The free API serves today plus 15 days; a later end_hour is an HTTP 400.
FORECAST_DAYS = 16
HOUR_S = 3600

Cell = tuple[float, float]
CellHours = tuple[dict[int, HourValues], int]
"""A cell's values by forecast hour, and the oldest fetch time among them (Unix s)."""
Sleep = Callable[[float], Awaitable[None]]
Jitter = Callable[[], float]
RateLimit = Literal["minutely", "hourly", "daily"]


def _jitter() -> float:
    return random.uniform(0.0, JITTER_S)


def rate_limit_of(response: httpx.Response) -> RateLimit | None:
    """Which free-API limit a 429 names, from Open-Meteo's `reason` text."""
    try:
        reason = (error_reason(response.json()) or "").lower()
    except ValueError:
        return None
    limits: tuple[RateLimit, ...] = ("minutely", "hourly", "daily")
    return next((limit for limit in limits if reason.startswith(limit)), None)


def round_cell(point: LatLon) -> Cell:
    """The 0.1° cell of a point. `+ 0.0` turns -0.0 into 0.0 so both share a key."""
    return (round(point.lat, 1) + 0.0, round(point.lon, 1) + 0.0)


def forecast_hours(
    start_utc: datetime | None, end_utc: datetime | None, now: datetime
) -> list[int]:
    """Unix times of every forecast hour from the hour holding `start_utc` to the first
    hour at or after `end_utc`, clamped to Open-Meteo's forecast range."""
    start = _as_utc(start_utc) if start_utc else now
    end = _as_utc(end_utc) if end_utc else start + DEFAULT_WINDOW
    first = int(start.timestamp()) // HOUR_S * HOUR_S
    last = -(-int(end.timestamp()) // HOUR_S) * HOUR_S
    today = int(now.timestamp()) // 86400 * 86400
    last = min(last, today + FORECAST_DAYS * 86400 - HOUR_S)
    return list(range(first, last + HOUR_S, HOUR_S))


def request_body(cells: Sequence[Cell], first_hour: int, last_hour: int) -> dict[str, Any]:
    """The JSON body of one POST /v1/forecast for these cells and hours (UTC)."""
    return {
        "latitude": [lat for lat, _ in cells],
        "longitude": [lon for _, lon in cells],
        "hourly": list(HOURLY_VARIABLES),
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timeformat": "unixtime",
        "start_hour": [_iso_hour(first_hour)],
        "end_hour": [_iso_hour(last_hour)],
    }


class OpenMeteoWeatherProvider:
    name = "open-meteo"

    def __init__(
        self,
        base_url: str,
        transport: httpx.AsyncBaseTransport | None = None,
        *,
        batch_size: int = BATCH_SIZE,
        cache_ttl_s: int = CACHE_TTL_S,
        retry_delays_s: Sequence[float] = RETRY_DELAYS_S,
        sleep: Sleep = asyncio.sleep,
        rate_limit_wait_s: float | None = None,
        jitter: Jitter = _jitter,
        proxy_token: str = "",
    ) -> None:
        self.base_url = base_url.rstrip("/")
        # Sent as X-Proxy-Token when set: the Open-Meteo proxy Worker
        # (infra/open-meteo-proxy) refuses requests without it.
        self.proxy_token = proxy_token
        self.transport = transport
        self.batch_size = batch_size
        self.cache_ttl_s = cache_ttl_s
        self.retry_delays_s = tuple(retry_delays_s)
        self.sleep = sleep
        # None: a minutely 429 gets the short backoff like any other (Checkpoints).
        self.rate_limit_wait_s = rate_limit_wait_s
        self.jitter = jitter
        self.http = ProviderHttp(HTTP_PROVIDER, transport=transport)

    async def hourly(
        self,
        points: list[LatLon],
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> list[HourlySeries | None]:
        if not points:
            return []
        hours = forecast_hours(start_utc, end_utc, datetime.now(UTC))
        if not hours:  # the whole window is past the forecast range
            return [None] * len(points)

        point_cells = [round_cell(p) for p in points]
        cells = list(dict.fromkeys(point_cells))
        started = time.perf_counter()
        by_cell, missing = await self._cached(cells, hours)
        if len(missing) < len(cells):
            log_provider_call(
                HTTP_PROVIDER,
                status="cached",
                latency_ms=(time.perf_counter() - started) * 1000,
                cache_hit=True,
                detail=f"cells={len(cells) - len(missing)}/{len(cells)}",
            )
        if missing:
            fetched = await self._fetch_cells(missing, hours)
            by_cell.update(fetched)

        series = {cell: _series(hours, by_cell[cell]) for cell in cells}
        return [series[cell] for cell in point_cells]

    # ------------------------------------------------------------ cache

    def _key(self, cell: Cell, hour: int) -> str:
        return cache.cache_key(CACHE_NAMESPACE, self.name, cell[0], cell[1], hour)

    async def _cached(
        self, cells: list[Cell], hours: list[int]
    ) -> tuple[dict[Cell, CellHours], list[Cell]]:
        """Fully cached cells with their hours, and the cells missing any hour."""
        keys = {(cell, hour): self._key(cell, hour) for cell in cells for hour in hours}
        found = await cache.get_many(list(keys.values()))
        by_cell: dict[Cell, CellHours] = {}
        missing: list[Cell] = []
        for cell in cells:
            entries = {hour: _entry(found.get(keys[cell, hour])) for hour in hours}
            read = {h: e for h, e in entries.items() if e is not None}
            if len(read) < len(entries):
                missing.append(cell)
            else:
                values = {h: v for h, (v, _) in read.items()}
                by_cell[cell] = (values, min(at for _, at in read.values()))
        return by_cell, missing

    async def _fetch_cells(self, cells: list[Cell], hours: list[int]) -> dict[Cell, CellHours]:
        batches = [cells[i : i + self.batch_size] for i in range(0, len(cells), self.batch_size)]
        results = await asyncio.gather(
            *(self._fetch_batch(batch, hours) for batch in batches), return_exceptions=True
        )
        out: dict[Cell, CellHours] = {}
        for result in results:
            if isinstance(result, BaseException):
                # Batches that succeeded are cached already, so a retry costs less.
                raise result
            out.update(result)
        return out

    async def _fetch_batch(self, cells: list[Cell], hours: list[int]) -> dict[Cell, CellHours]:
        body = await self._post(request_body(cells, hours[0], hours[-1]))
        fetched_at = int(datetime.now(UTC).timestamp())
        try:
            parsed = parse_forecast(body, expected_locations=len(cells))
        except OpenMeteoParseError as exc:
            raise WeatherError(
                f"Open-Meteo returned a forecast the app could not read: {exc}"
            ) from exc

        wanted = set(hours)
        out: dict[Cell, CellHours] = {}
        to_cache: dict[str, dict[str, Any]] = {}
        for cell, series in zip(cells, parsed, strict=True):
            values = {h: v for h, v in hour_values(series).items() if h in wanted}
            out[cell] = (values, fetched_at)
            for hour, row in values.items():
                to_cache[self._key(cell, hour)] = {"at": fetched_at, "v": list(row)}
            # Hours Open-Meteo left out are not cached: the next call asks again.
        await cache.set_many(to_cache, self.cache_ttl_s)
        return out

    # ------------------------------------------------------------ HTTP

    def _headers(self) -> dict[str, str]:
        return {PROXY_TOKEN_HEADER: self.proxy_token} if self.proxy_token else {}

    async def _post(self, body: dict[str, Any]) -> Any:
        url = f"{self.base_url}{FORECAST_PATH}"
        locations = len(body["latitude"])
        delays = list(self.retry_delays_s)
        waited = False
        attempt = 0
        while True:
            attempt += 1
            detail = f"locations={locations} attempt={attempt}"
            try:
                response = await self.http.post(
                    url, json=body, headers=self._headers(), log_detail=detail
                )
            except httpx.TimeoutException as exc:
                # A timeout already cost the full client timeout; retrying would hold the
                # Trip plan for tens of seconds.
                raise WeatherError("Open-Meteo did not answer in time.") from exc
            except httpx.TransportError as exc:
                if not delays:
                    raise WeatherError("Could not reach Open-Meteo.") from exc
                await self.sleep(delays.pop(0))
                continue

            status = response.status_code
            if status == httpx.codes.OK:
                try:
                    return response.json()
                except ValueError as exc:
                    raise WeatherError(
                        "Open-Meteo returned a response the app could not read."
                    ) from exc
            if status == httpx.codes.TOO_MANY_REQUESTS:
                limit = rate_limit_of(response)
                if limit in ("hourly", "daily"):
                    self._log_limit(limit, locations, attempt, "action=fail")
                    raise WeatherError(self._message(response))
                if limit == "minutely" and self.rate_limit_wait_s is not None:
                    if waited:
                        self._log_limit(limit, locations, attempt, "action=fail")
                        raise WeatherError(self._message(response))
                    wait_s = self._rate_limit_wait(response) + self.jitter()
                    self._log_limit(limit, locations, attempt, f"action=wait wait_s={wait_s:.1f}")
                    waited = True
                    # asyncio.sleep, after core.http has released its slot.
                    await self.sleep(wait_s)
                    continue
                self._log_limit(
                    limit, locations, attempt, "action=backoff" if delays else "action=fail"
                )
            if status == httpx.codes.TOO_MANY_REQUESTS or status >= 500:
                if not delays:
                    raise WeatherError(self._message(response))
                await self.sleep(delays.pop(0))
                continue
            raise WeatherError(self._message(response))

    def _rate_limit_wait(self, response: httpx.Response) -> float:
        """Retry-After in seconds if given, else `rate_limit_wait_s`; at most the cap."""
        assert self.rate_limit_wait_s is not None
        wait = self.rate_limit_wait_s
        with contextlib.suppress(ValueError):  # absent, or an HTTP date: use the default
            wait = float(response.headers.get("retry-after", ""))
        return max(0.0, min(wait, MAX_RATE_LIMIT_WAIT_S))

    @staticmethod
    def _log_limit(limit: RateLimit | None, locations: int, attempt: int, action: str) -> None:
        logger.warning(
            "provider=%s status=429 reason=%s locations=%d attempt=%d %s plan_id=%s",
            HTTP_PROVIDER,
            limit or "unknown",
            locations,
            attempt,
            action,
            current_plan_id.get(),
        )

    @staticmethod
    def _message(response: httpx.Response) -> str:
        try:
            reason = error_reason(response.json())
        except ValueError:
            reason = None
        status = response.status_code
        if reason:
            return f"Open-Meteo (HTTP {status}): {reason}"
        return f"Open-Meteo failed (HTTP {status})."


def _entry(raw: Any) -> tuple[HourValues, int] | None:
    """A cached hour as (values, fetch time); None if absent or not in the v2 shape."""
    if not isinstance(raw, dict):
        return None
    at, values = raw.get("at"), raw.get("v")
    if not isinstance(at, int) or isinstance(at, bool) or not isinstance(values, list):
        return None
    return tuple(values), at


def _series(hours: list[int], cell: CellHours) -> HourlySeries:
    values, fetched_at = cell
    series = series_from_hours(hours, values)
    return series.model_copy(update={"updated_at": datetime.fromtimestamp(fetched_at, UTC)})


def _as_utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)


def _iso_hour(unix_s: int) -> str:
    return datetime.fromtimestamp(unix_s, UTC).strftime("%Y-%m-%dT%H:%M")
