"""API seam: POST /api/plan when forecasts are missing (ADR-0002, ADR-0006).

Open-Meteo is a live provider whose transport always answers 503 (its retries sleep for
no time), NWS replays the recorded responses (weather/tests/nws_replay.py), and the
Ranking tests use a fake WeatherProvider with calm weather everywhere except a box where
it has no forecast. The Routes are the recorded Woodridge -> Denver ones: r0 along I-80
(lat ~41), r1 along I-70 (lat ~39) and r2 north through South Dakota (lat ~43.7).
"""

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
import time_machine

from core.testing import plan_request, routing_fixture, use_providers
from routing.schemas import LatLon
from weather.providers.base import WeatherProvider
from weather.providers.failover import FailoverWeatherProvider
from weather.providers.open_meteo import OpenMeteoWeatherProvider
from weather.schemas import HourlySeries
from weather.tests.nws_replay import GRID_FIXTURES, NWS_RECORDED_AT, NwsReplay

HOUR_S = 3600
FIRST_HOUR = int(datetime(2026, 12, 3, tzinfo=UTC).timestamp())
CALM = HourlySeries(
    times=[FIRST_HOUR + i * HOUR_S for i in range(96)],
    wind_mph=[5.0] * 96,
    gust_mph=[10.0] * 96,
    rain_in=[0.0] * 96,
    showers_in=[0.0] * 96,
    snowfall_in=[0.0] * 96,
    provider="fake",
)
# LOT's and LBF's precipitation layers end here (fixtures/nws/README.md).
LOT_LBF_HORIZON = datetime(2026, 12, 6, tzinfo=UTC)


async def _no_sleep(_: float) -> None:
    return None


class OpenMeteoDown:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(503, json={"error": True, "reason": "scripted outage"})

    def provider(self) -> OpenMeteoWeatherProvider:
        return OpenMeteoWeatherProvider(
            "https://om.example.test", transport=httpx.MockTransport(self), sleep=_no_sleep
        )


class CalmExceptIn:
    """Calm weather everywhere; no forecast (None) where `missing(point)` holds."""

    name = "fake"

    def __init__(self, missing: Callable[[LatLon], bool]) -> None:
        self.missing = missing

    async def hourly(self, points, start_utc=None, end_utc=None):
        return [None if self.missing(p) else CALM for p in points]


@pytest.fixture
def plan(client):
    def post(weather: WeatherProvider, **overrides: Any) -> dict[str, Any]:
        with use_providers(routing=routing_fixture(), weather=weather):
            response = client.post(
                "/api/plan", plan_request(**overrides), content_type="application/json"
            )
        assert response.status_code == 200, response.content
        body: dict[str, Any] = response.json()
        return body

    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        yield post


def checkpoints(body: dict[str, Any]) -> list[dict[str, Any]]:
    return [cp for route in body["routes"] for cp in route["checkpoints"]]


def routes_by_id(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {route["id"]: route for route in body["routes"]}


def unknown_share(route: dict[str, Any]) -> float:
    share: float = route["summary"]["level_miles"]["unknown"] / route["distance_mi"]
    return share


def eta(cp: dict[str, Any]) -> datetime:
    return datetime.fromisoformat(cp["eta_utc"].replace("Z", "+00:00"))


# ---------------------------------------------------------------- Open-Meteo -> NWS


def test_when_open_meteo_fails_checkpoints_are_graded_from_nws(plan):
    open_meteo, nws = OpenMeteoDown(), NwsReplay()
    body = plan(FailoverWeatherProvider(open_meteo.provider(), nws.provider()))

    # Each Open-Meteo batch got its first try and 3 retries before NWS was asked.
    sent = [r.content for r in open_meteo.requests]
    assert sent and all(sent.count(body) == 4 for body in sent)
    cps = checkpoints(body)
    assert cps and all(cp["risk_level"] != "unknown" for cp in cps)
    assert all(cp["wind_mph"] is not None for cp in cps)
    for route in body["routes"]:
        assert route["summary"]["level_miles"]["unknown"] == 0
        assert route["summary"]["avg_risk"] is not None
    # Every point is asked once and each grid cell is fetched once for all Checkpoints.
    assert len(nws.points_paths()) == len(set(nws.points_paths()))
    assert sorted(nws.grid_paths()) == sorted(f"/gridpoints/{g}" for g in GRID_FIXTURES)


def test_when_every_provider_fails_every_checkpoint_is_unknown(plan):
    nws = NwsReplay(failing_grids=set(GRID_FIXTURES))
    body = plan(FailoverWeatherProvider(OpenMeteoDown().provider(), nws.provider()))

    assert all(cp["risk_level"] == "unknown" for cp in checkpoints(body))
    assert all(cp["wind_mph"] is None and cp["levels"] is None for cp in checkpoints(body))
    for route in body["routes"]:
        summary = route["summary"]
        assert summary["level_miles"]["unknown"] == pytest.approx(route["distance_mi"], abs=0.06)
        assert summary["avg_risk"] is None
        # Every Route exceeds 20% Unknown miles, so every Route stays eligible.
        assert summary["eligible"] is True
    assert body["recommendation"]["route_id"] == "r0"  # then the fastest


def test_checkpoints_past_the_forecast_horizon_are_unknown(plan):
    # Leaving 2026-12-05 12:00 in Chicago (18:00Z): LOT's and LBF's precipitation ends
    # six hours later, so the rest of the drive east of the Denver grid (BOU, which runs
    # to 2026-12-10) has no complete forecast.
    nws = NwsReplay()
    body = plan(
        FailoverWeatherProvider(OpenMeteoDown().provider(), nws.provider()),
        departure_local="2026-12-05T12:00",
    )

    cps = checkpoints(body)
    before = [cp for cp in cps if eta(cp) < LOT_LBF_HORIZON]
    after_east = [cp for cp in cps if eta(cp) >= LOT_LBF_HORIZON and cp["position"][0] > -102]
    assert before and after_east
    assert all(cp["risk_level"] != "unknown" for cp in before)
    assert all(cp["risk_level"] == "unknown" for cp in after_east)
    for route in body["routes"]:
        unknown_mi = sum(
            cp["owned_mi"] for cp in route["checkpoints"] if cp["risk_level"] == "unknown"
        )
        assert route["summary"]["level_miles"]["unknown"] == pytest.approx(unknown_mi, abs=0.06)
        assert unknown_mi > 0


# ---------------------------------------------------------------- 20% eligibility


def _iowa_nebraska_i80(p: LatLon) -> bool:
    """A box over I-80 from the Mississippi to North Platte: most of r0, none of r1 or r2."""
    return -100.0 <= p.lon <= -91.0 and 40.5 <= p.lat <= 42.2


def test_a_route_over_20_percent_unknown_loses_to_a_better_known_route(plan):
    body = plan(CalmExceptIn(_iowa_nebraska_i80))

    routes = routes_by_id(body)
    assert unknown_share(routes["r0"]) > 0.2
    assert routes["r0"]["summary"]["eligible"] is False
    assert unknown_share(routes["r1"]) <= 0.2 and routes["r1"]["summary"]["eligible"] is True
    assert unknown_share(routes["r2"]) <= 0.2 and routes["r2"]["summary"]["eligible"] is True
    # r0 is the fastest and every known mile is calm, but it cannot be recommended.
    assert body["recommendation"]["route_id"] == "r1"
    assert [r["id"] for r in body["routes"]][-1] == "r0"


def test_when_every_route_is_over_20_percent_unknown_all_stay_eligible(plan):
    body = plan(CalmExceptIn(lambda p: p.lon < -96.0))

    for route in body["routes"]:
        assert unknown_share(route) > 0.2
        assert route["summary"]["eligible"] is True
        assert route["summary"]["avg_risk"] is not None
    assert body["recommendation"]["route_id"] == "r0"
