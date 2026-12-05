"""Live TomTom RoutingProvider, driven by httpx.MockTransport replaying the recorded bodies.

No test calls TomTom: the transport answers each request with the recording for the
nearest Demo preset (or the via recording for its side), and records the request so the
tests can check the parameters TomTom would receive.
"""

import asyncio
import json
import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from django.conf import settings

from core.testing import RECORDED_NOW, use_providers
from routing.providers.base import RoutingError
from routing.providers.fixture import RECORDED_TRIPS
from routing.providers.tomtom import TomTomRoutingProvider, format_depart_at
from routing.schemas import LatLon, Route, Waypoint
from routing.tomtom_parse import METERS_PER_MILE
from trip_plan.gvw import gross_vehicle_weight_kg

FIXTURES = Path(settings.ROUTING_FIXTURE_DIR)
API_KEY = "test-secret-key-0123456789"
DEPART = datetime(2026, 12, 3, 14, 0, tzinfo=UTC)

# Demo presets as recorded: slug -> Load weight (lb) used for the recording.
PRESET_LOADS = {
    "woodridge-denver": 42_000,
    "chicago-minneapolis": 25_000,
    "chicago-dallas": 35_000,
    "chicago-toronto": 20_000,
}
VIA_POINTS = {
    "left": (42.67, -96.13),
    "right": (38.82, -96.91),
    "near": (40.8136, -96.7026),
}


def _body(name: str) -> dict[str, Any]:
    with (FIXTURES / f"{name}.json").open(encoding="utf-8") as f:
        body: dict[str, Any] = json.load(f)
    return body


def _locations(request: httpx.Request) -> list[tuple[float, float]]:
    segment = request.url.path.removeprefix("/routing/1/calculateRoute/").removesuffix("/json")
    out = []
    for pair in segment.split(":"):
        lat, lon = pair.split(",")
        out.append((float(lat), float(lon)))
    return out


def _recording_for(request: httpx.Request) -> str:
    points = _locations(request)
    if len(points) == 3:
        via = points[1]
        return next(
            f"via-{side}" for side, p in VIA_POINTS.items() if p == pytest.approx(via, abs=1e-6)
        )
    (o_lat, o_lon), (d_lat, d_lon) = points
    return next(
        slug
        for slug, (o, d) in RECORDED_TRIPS.items()
        if abs(o.lat - o_lat) < 0.01
        and abs(o.lon - o_lon) < 0.01
        and abs(d.lat - d_lat) < 0.01
        and abs(d.lon - d_lon) < 0.01
    )


class Replay:
    """MockTransport handler: answers with the matching recording and keeps the requests."""

    def __init__(self, respond: Callable[[httpx.Request], httpx.Response] | None = None) -> None:
        self.requests: list[httpx.Request] = []
        self.respond = respond

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.respond is not None:
            return self.respond(request)
        return httpx.Response(200, json=_body(_recording_for(request)))

    def provider(
        self, api_key: str = API_KEY, now: datetime = RECORDED_NOW
    ) -> TomTomRoutingProvider:
        return TomTomRoutingProvider(
            api_key=api_key, transport=httpx.MockTransport(self), clock=lambda: now
        )


def _routes(provider: TomTomRoutingProvider, slug: str, **kwargs: Any):
    origin, destination = RECORDED_TRIPS[slug]
    gvw = gross_vehicle_weight_kg(PRESET_LOADS[slug])
    with use_providers():  # clears the provider cache on entry and exit
        return asyncio.run(provider.routes(origin, destination, DEPART, gvw, **kwargs))


# ---------------------------------------------------------------- past departures (Replay)


def _depart_at(request: httpx.Request) -> datetime:
    return datetime.fromisoformat(request.url.params["departAt"].replace("Z", "+00:00"))


@pytest.mark.parametrize("days_ago", [0.5, 3, 7, 12, 29])
def test_a_past_departure_is_never_sent_as_departAt(days_ago):
    now = RECORDED_NOW
    depart = now - timedelta(days=days_ago)
    replay = Replay()
    origin, destination = RECORDED_TRIPS["woodridge-denver"]
    with use_providers():
        asyncio.run(replay.provider(now=now).routes(origin, destination, depart, 34_927.0))

    [request] = replay.requests
    sent = _depart_at(request)
    assert sent >= now
    assert sent - now < timedelta(days=7)
    # Same weekday and time of day (Chicago has no DST change in these weeks).
    assert (sent - depart) % timedelta(days=7) == timedelta(0)


def test_a_future_departure_is_sent_unchanged():
    replay = Replay()
    _routes(replay.provider(now=DEPART - timedelta(hours=2)), "woodridge-denver")
    assert _depart_at(replay.requests[0]) == DEPART


def test_a_past_departure_gets_the_same_route_times_as_the_shifted_one():
    # A Route holds distances and drive times from the origin, never absolute times, so the
    # plan anchors it at the requested departure whatever departAt was sent.
    origin, destination = RECORDED_TRIPS["woodridge-denver"]
    past = DEPART - timedelta(days=10)
    with use_providers():
        replayed = asyncio.run(Replay().provider().routes(origin, destination, past, 34_927.0))
    with use_providers():
        direct = asyncio.run(
            Replay()
            .provider(now=DEPART - timedelta(days=11))
            .routes(origin, destination, past, 34_927.0)
        )
    assert replayed == direct
    assert replayed[0].profile[-1].drive_time_s == replayed[0].drive_time_s


def test_replans_on_the_same_weekday_and_time_share_a_cache_entry():
    replay = Replay()
    provider = replay.provider()
    origin, destination = RECORDED_TRIPS["woodridge-denver"]

    async def three() -> None:
        for days_ago in (7, 14, 21):
            await provider.routes(origin, destination, DEPART - timedelta(days=days_ago), 34_927.0)
        # Another weekday is another entry.
        await provider.routes(origin, destination, DEPART - timedelta(days=1), 34_927.0)

    with use_providers():
        asyncio.run(three())

    assert len(replay.requests) == 2


# ---------------------------------------------------------------- request parameters


@pytest.mark.parametrize("slug", sorted(PRESET_LOADS))
def test_request_asks_for_truck_routes_at_the_gvw_and_departure(slug):
    replay = Replay()
    _routes(replay.provider(), slug)

    [request] = replay.requests
    assert request.method == "GET"
    assert request.url.host == "api.tomtom.com"
    origin, destination = RECORDED_TRIPS[slug]
    assert _locations(request) == [(origin.lat, origin.lon), (destination.lat, destination.lon)]
    params = dict(request.url.params)
    gvw_kg = round(min(35_000 + PRESET_LOADS[slug], 80_000) * 0.45359237)
    assert params == {
        "key": API_KEY,
        "travelMode": "truck",
        "vehicleCommercial": "true",
        "vehicleWeight": str(gvw_kg),
        "maxAlternatives": "2",
        "departAt": "2026-12-03T14:00:00Z",
        "traffic": "false",
        "instructionsType": "coded",
        "routeRepresentation": "polyline",
        "computeTravelTimeFor": "all",
    }


def test_depart_at_is_sent_in_utc():
    chicago_8am = datetime.fromisoformat("2026-12-03T08:00:00-06:00")
    assert format_depart_at(chicago_8am) == "2026-12-03T14:00:00Z"
    assert format_depart_at(datetime(2026, 12, 3, 14, 0)) == "2026-12-03T14:00:00Z"


def test_via_waypoint_goes_between_origin_and_destination():
    replay = Replay()
    lat, lon = VIA_POINTS["left"]
    routes = _routes(
        replay.provider(),
        "woodridge-denver",
        via=[Waypoint(lat=lat, lon=lon, side="left")],
        max_alternatives=0,
    )

    [request] = replay.requests
    assert _locations(request)[1] == (lat, lon)
    assert request.url.params["maxAlternatives"] == "0"
    assert [r.id for r in routes] == ["via-left-0"]


# ---------------------------------------------------------------- Routes from the recordings


@pytest.mark.parametrize("slug", sorted(PRESET_LOADS))
def test_every_demo_preset_gives_three_routes_with_profiles(slug):
    routes = _routes(Replay().provider(), slug)
    raw_routes = _body(slug)["routes"]

    assert [r.id for r in routes] == ["r0", "r1", "r2"]
    origin, destination = RECORDED_TRIPS[slug]
    for route, raw in zip(routes, raw_routes, strict=True):
        summary = raw["summary"]
        assert route.distance_mi == pytest.approx(summary["lengthInMeters"] / METERS_PER_MILE)
        assert route.drive_time_s == summary["travelTimeInSeconds"]

        start_lon, start_lat = route.polyline[0]
        end_lon, end_lat = route.polyline[-1]
        assert abs(start_lat - origin.lat) < 0.1 and abs(start_lon - origin.lon) < 0.1
        assert abs(end_lat - destination.lat) < 0.2 and abs(end_lon - destination.lon) < 0.2

        # The profile runs from (0, 0) to the totals, never going back in distance or time.
        assert route.profile[0].distance_mi == 0 and route.profile[0].drive_time_s == 0
        assert route.profile[-1].distance_mi == pytest.approx(route.distance_mi)
        assert route.profile[-1].drive_time_s == pytest.approx(route.drive_time_s)
        for a, b in zip(route.profile, route.profile[1:], strict=False):
            assert b.distance_mi > a.distance_mi
            assert b.drive_time_s >= a.drive_time_s

        # Its points are TomTom's per-instruction offsets and times.
        instructions = raw["guidance"]["instructions"]
        assert all("travelTimeInSeconds" in i for i in instructions)
        by_distance = {round(p.distance_mi, 6): p.drive_time_s for p in route.profile}
        middle = instructions[len(instructions) // 2]
        key = round(middle["routeOffsetInMeters"] / METERS_PER_MILE, 6)
        assert by_distance[key] == middle["travelTimeInSeconds"]


def test_routes_are_capped_at_one_plus_max_alternatives():
    routes = _routes(Replay().provider(), "chicago-dallas", max_alternatives=1)
    assert [r.id for r in routes] == ["r0", "r1"]


# ---------------------------------------------------------------- cache


def test_a_repeated_call_is_served_from_the_cache(caplog):
    replay = Replay()
    provider = replay.provider()
    origin, destination = RECORDED_TRIPS["woodridge-denver"]

    async def twice() -> tuple[list[Route], list[Route]]:
        first = await provider.routes(origin, destination, DEPART, 34_927.0)
        second = await provider.routes(origin, destination, DEPART, 34_927.0)
        return first, second

    with use_providers(), caplog.at_level(logging.INFO, logger="providers"):
        first, second = asyncio.run(twice())

    assert len(replay.requests) == 1
    assert first == second
    lines = [r.getMessage() for r in caplog.records if r.name == "providers"]
    assert any("provider=tomtom_routing" in m and "cache_hit=False" in m for m in lines)
    assert any("provider=tomtom_routing" in m and "cache_hit=True" in m for m in lines)


# ---------------------------------------------------------------- errors


def _timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout(f"timed out: {request.url}", request=request)


def _error(respond: Callable[[httpx.Request], httpx.Response]) -> RoutingError:
    with pytest.raises(RoutingError) as info:
        _routes(Replay(respond).provider(), "woodridge-denver")
    return info.value


def test_no_route_found_carries_tomtoms_message():
    error = _error(
        lambda _: httpx.Response(
            400,
            json={
                "formatVersion": "0.0.12",
                "detailedError": {"code": "NO_ROUTE_FOUND", "message": "No valid route found."},
            },
        )
    )
    assert error.no_route
    assert error.message == "TomTom: No valid route found."


def test_unmatchable_point_is_no_route():
    description = (
        "Engine error while executing route request: MAP_MATCHING_FAILURE: Origin (41.7, -88.0)"
    )
    error = _error(lambda _: httpx.Response(400, json={"error": {"description": description}}))
    assert error.no_route
    assert error.message == f"TomTom: {description}"


def test_bad_input_is_a_routing_failure_with_tomtoms_message():
    error = _error(
        lambda _: httpx.Response(
            400, json={"detailedError": {"code": "BAD_INPUT", "message": "departAt is invalid"}}
        )
    )
    assert not error.no_route
    assert error.message == "TomTom: departAt is invalid"


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        (403, "TomTom refused the routing request (HTTP 403)"),
        (429, "quota or rate limit was reached (HTTP 429)"),
        (503, "TomTom routing failed (HTTP 503)."),
    ],
)
def test_non_json_errors_get_a_safe_message(status, expected):
    error = _error(
        lambda _: httpx.Response(
            status, text="<error>Developer Inactive</error>", headers={"content-type": "text/xml"}
        )
    )
    assert not error.no_route
    assert expected in error.message
    assert API_KEY not in error.message


def test_timeout_is_a_routing_failure_without_the_url():
    error = _error(_timeout)
    assert error.message == "TomTom routing did not answer in time. Try again."
    assert API_KEY not in error.message


def test_a_message_echoing_the_key_is_redacted():
    error = _error(
        lambda r: httpx.Response(
            400, json={"detailedError": {"code": "BAD_INPUT", "message": f"bad url {r.url}"}}
        )
    )
    assert API_KEY not in error.message
    assert "key=***" in error.message


def test_empty_routes_is_no_route():
    error = _error(lambda _: httpx.Response(200, json={"formatVersion": "0.0.12", "routes": []}))
    assert error.no_route


def test_errors_are_not_cached():
    calls = 0

    def flaky(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(503, text="busy")
        return httpx.Response(200, json=_body("woodridge-denver"))

    provider = Replay(flaky).provider()
    origin, destination = RECORDED_TRIPS["woodridge-denver"]

    async def retry() -> list[Route]:
        with pytest.raises(RoutingError):
            await provider.routes(origin, destination, DEPART, 34_927.0)
        return await provider.routes(origin, destination, DEPART, 34_927.0)

    with use_providers():
        routes = asyncio.run(retry())
    assert calls == 2
    assert len(routes) == 3


def test_missing_key_fails_without_calling_tomtom():
    replay = Replay()
    with pytest.raises(RoutingError) as info:
        _routes(replay.provider(api_key=""), "woodridge-denver")
    assert "TOMTOM_API_KEY" in info.value.message
    assert replay.requests == []


def test_live_registry_reads_the_key_from_settings(settings):
    from core import providers

    settings.ROUTING_PROVIDER = "live"
    settings.TOMTOM_API_KEY = API_KEY
    provider = providers.routing_provider()
    assert isinstance(provider, TomTomRoutingProvider)
    assert provider.api_key == API_KEY


def test_latlon_rounding_keeps_six_decimals():
    replay = Replay(lambda _: httpx.Response(200, json=_body("woodridge-denver")))
    provider = replay.provider()
    with use_providers():
        asyncio.run(
            provider.routes(
                LatLon(lat=41.74701234567, lon=-88.0503),
                LatLon(lat=39.7392, lon=-104.9903),
                DEPART,
                34_927.0,
            )
        )
    assert replay.requests[0].url.path.startswith("/routing/1/calculateRoute/41.747012,-88.050300:")
