"""Live TomTom Calculate Route provider in truck mode (ADR-0001).

One GET per call:

    https://api.tomtom.com/routing/1/calculateRoute/{lat,lon:...}/json?travelMode=truck&...

- `vehicleWeight` is the Gross vehicle weight in kg (the caller computes it; see
  `trip_plan.gvw`), so TomTom applies weight restrictions.
- `departAt` is the Departure time in UTC. `traffic=false` ignores live incidents but keeps
  TomTom's historic (typical) speeds for that weekday and time of day. A Departure time
  that has passed (a Replay) is never sent: `routing.depart_shift` moves it forward by whole
  weeks to the same weekday and local time. A parsed Route holds only distances and drive
  times from the origin, so nothing in it needs shifting back.
- Cache key: locations, the request parameters without `departAt`, and the origin-local
  weekday and time of day of the requested departure. Typical speeds depend on nothing
  more, so a replan at the same weekday and time hits the cache whatever the date.
- `instructionsType=coded` returns `guidance.instructions[]` with cumulative
  `routeOffsetInMeters` and `travelTimeInSeconds`; `routing.tomtom_parse` turns them into
  each Route's distance-to-time profile.

The API key is read from settings by `core.providers` and only ever sent to TomTom as the
`key` query parameter. `core.http` logs the path without the query string, and error messages
never echo the URL. Response bodies are cached (`core.cache`) under a key that leaves the API
key out.
"""

import re
import time
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from core.cache import cache_key, cached
from core.http import ProviderHttp, log_provider_call
from routing.depart_shift import future_departure
from routing.providers.base import RoutingError
from routing.schemas import LatLon, Route, Waypoint
from routing.tomtom_parse import TomTomParseError, parse_tomtom_routes
from trip_plan.timezone import timezone_at

BASE_URL = "https://api.tomtom.com/routing/1/calculateRoute"
HTTP_PROVIDER = "tomtom_routing"
# Typical-traffic routes depend on the weekday and time of day only (the key has no date),
# so a week keeps repeat plans (and the plan_id rebuild) off the daily quota.
CACHE_TTL_S = 7 * 86400
# Long hauls with 2 alternatives take TomTom a few seconds.
TIMEOUT_S = 20.0

# TomTom error codes that mean "there is no route for these points", not "TomTom failed".
NO_ROUTE_CODES = frozenset({"NO_ROUTE_FOUND", "MAP_MATCHING_FAILURE"})
_CODE_IN_TEXT = re.compile(r"\b(" + "|".join(sorted(NO_ROUTE_CODES)) + r")\b")


def format_depart_at(depart_utc: datetime) -> str:
    """`departAt` in UTC, e.g. 2026-12-03T14:00:00Z. A naive datetime is taken as UTC."""
    aware = depart_utc if depart_utc.tzinfo else depart_utc.replace(tzinfo=UTC)
    return aware.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def format_locations(points: list[LatLon]) -> str:
    """The path segment `lat,lon:lat,lon:...` (origin, via points, destination)."""
    return ":".join(f"{p.lat:.6f},{p.lon:.6f}" for p in points)


def request_params(depart_utc: datetime, gvw_kg: float, max_alternatives: int) -> dict[str, str]:
    """Query parameters for one Calculate Route call, without the API key. The caller
    passes a departure that is not in the past."""
    return {
        "travelMode": "truck",
        "vehicleCommercial": "true",
        "vehicleWeight": str(round(gvw_kg)),
        "maxAlternatives": str(max_alternatives),
        "departAt": format_depart_at(depart_utc),
        "traffic": "false",
        "instructionsType": "coded",
        "routeRepresentation": "polyline",
        "computeTravelTimeFor": "all",
    }


class TomTomRoutingProvider:
    name = "tomtom"

    def __init__(
        self,
        api_key: str,
        transport: httpx.AsyncBaseTransport | None = None,
        *,
        base_url: str = BASE_URL,
        cache_ttl_s: int = CACHE_TTL_S,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self.clock = clock
        self.api_key = api_key
        self.transport = transport
        self.base_url = base_url.rstrip("/")
        self.cache_ttl_s = cache_ttl_s
        self.http = ProviderHttp(HTTP_PROVIDER, transport=transport, timeout_s=TIMEOUT_S)

    async def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        depart_utc: datetime,
        gvw_kg: float,
        via: list[Waypoint] | None = None,
        max_alternatives: int = 2,
    ) -> list[Route]:
        if not self.api_key:
            raise RoutingError(
                "Live routing is not configured on the server (TOMTOM_API_KEY is not set)."
            )
        locations = format_locations([origin, *(via or []), destination])
        tz_name = timezone_at(origin.lat, origin.lon)
        sent_utc = future_departure(depart_utc, self.clock(), tz_name)
        params = request_params(sent_utc, gvw_kg, max_alternatives)
        key_params = {k: v for k, v in params.items() if k != "departAt"}
        local = depart_utc.astimezone(ZoneInfo(tz_name))

        started = time.perf_counter()
        body, hit = await cached(
            cache_key(HTTP_PROVIDER, locations, key_params, local.weekday(), f"{local:%H:%M}"),
            self.cache_ttl_s,
            lambda: self._fetch(locations, params),
        )
        if hit:
            log_provider_call(
                HTTP_PROVIDER,
                status="cached",
                latency_ms=(time.perf_counter() - started) * 1000,
                cache_hit=True,
            )

        id_prefix = f"via-{via[0].side or 'near'}-" if via else "r"
        try:
            routes = parse_tomtom_routes(body, id_prefix=id_prefix)
        except (TomTomParseError, KeyError, TypeError, ValueError) as exc:
            raise RoutingError("TomTom returned a route the app could not read.") from exc
        if not routes:
            raise RoutingError("TomTom found no truck route for this trip.", no_route=True)
        return routes[: 1 + max_alternatives]

    async def _fetch(self, locations: str, params: Mapping[str, str]) -> dict[str, Any]:
        url = f"{self.base_url}/{locations}/json"
        try:
            response = await self.http.get(url, params={**params, "key": self.api_key})
        except httpx.TimeoutException as exc:
            raise RoutingError("TomTom routing did not answer in time. Try again.") from exc
        except httpx.HTTPError as exc:
            # str(exc) can hold the URL with the key, so it is never shown.
            raise RoutingError("Could not reach TomTom routing. Try again.") from exc

        if response.status_code != httpx.codes.OK:
            raise self._error(response)
        try:
            body = response.json()
        except ValueError as exc:
            raise RoutingError("TomTom returned a response the app could not read.") from exc
        if not isinstance(body, dict):
            raise RoutingError("TomTom returned a response the app could not read.")
        return body

    def _error(self, response: httpx.Response) -> RoutingError:
        """A RoutingError carrying TomTom's own message when the body has one."""
        status = response.status_code
        code, message = _tomtom_error(response)
        if message:
            no_route = code in NO_ROUTE_CODES or bool(_CODE_IN_TEXT.search(message))
            return RoutingError(f"TomTom: {self._redact(message)}", no_route=no_route)
        # Auth and quota errors come back as text/xml without the documented JSON shape.
        if status in (httpx.codes.UNAUTHORIZED, httpx.codes.FORBIDDEN):
            return RoutingError(
                f"TomTom refused the routing request (HTTP {status}). "
                "The server's TomTom API key may be invalid or inactive."
            )
        if status == httpx.codes.TOO_MANY_REQUESTS:
            return RoutingError(
                "TomTom's routing quota or rate limit was reached (HTTP 429). Try again later."
            )
        return RoutingError(f"TomTom routing failed (HTTP {status}).")

    def _redact(self, text: str) -> str:
        return text.replace(self.api_key, "***") if self.api_key else text


def _tomtom_error(response: httpx.Response) -> tuple[str | None, str | None]:
    """(code, message) from `{"detailedError": {code, message}}` or the older
    `{"error": {"description"}}`; (None, None) when the body is neither."""
    try:
        body = response.json()
    except ValueError:
        return None, None
    if not isinstance(body, dict):
        return None, None
    detailed = body.get("detailedError")
    if isinstance(detailed, dict):
        raw_code = detailed.get("code")
        raw_message = detailed.get("message")
        code = raw_code if isinstance(raw_code, str) and raw_code else None
        message = raw_message if isinstance(raw_message, str) and raw_message else None
        return code, message or code
    error = body.get("error")
    if isinstance(error, dict):
        description = error.get("description")
        if isinstance(description, str) and description:
            match = _CODE_IN_TEXT.search(description)
            return (match.group(1) if match else None), description
    return None, None
