"""`PlanResponse.forecast`: providers, update time, stale time and coverage (ticket 11).

The pure assembly (`trip_plan.forecast_meta`) is checked on its own, then through
POST /api/plan and `build_trip_plan` with the fixture, a partial NWS failure and a total
weather failure.
"""

import asyncio
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
import time_machine

from checkpoints.schemas import Checkpoint
from core.testing import RECORDED_NOW, plan_request, routing_fixture, use_providers, weather_fixture
from risk.schemas import CheckpointRiskLevel
from trip_plan.forecast_meta import forecast_meta
from trip_plan.schemas import PlanRequest
from trip_plan.service import build_trip_plan, rebuild_trip_plan
from trip_plan.tests.test_unknown_api import OpenMeteoDown
from weather.providers.failover import FailoverWeatherProvider
from weather.providers.open_meteo import CACHE_TTL_S as OPEN_METEO_CACHE_TTL_S
from weather.schemas import HourlySeries
from weather.tests.nws_replay import GRID_FIXTURES, NWS_RECORDED_AT, NwsReplay

WEATHER = Path(__file__).resolve().parents[2] / "weather" / "tests" / "fixtures"
WOODRIDGE_DENVER = WEATHER / "woodridge-denver.json"
# properties.updateTime in weather/tests/fixtures/nws/gridpoints-*.json.
LOT_ISSUED = datetime(2026, 12, 2, 21, 35, 58, tzinfo=UTC)
LBF_ISSUED = datetime(2026, 12, 2, 23, 17, 46, tzinfo=UTC)
BOU_ISSUED = datetime(2026, 12, 2, 19, 38, 38, tzinfo=UTC)


def series(provider: str, updated_at: datetime | None) -> HourlySeries:
    return HourlySeries(
        times=[],
        wind_mph=[],
        gust_mph=[],
        rain_in=[],
        showers_in=[],
        snowfall_in=[],
        provider=provider,
        updated_at=updated_at,
    )


def checkpoint(level: CheckpointRiskLevel) -> Checkpoint:
    return Checkpoint(
        position=(-88.0, 41.7),
        distance_mi=0,
        eta_utc=RECORDED_NOW,
        owned_mi=10,
        risk_level=level,
    )


def utc(raw: str | None) -> datetime | None:
    return None if raw is None else datetime.fromisoformat(raw.replace("Z", "+00:00"))


def all_checkpoints(body: dict[str, Any]) -> list[dict[str, Any]]:
    return [cp for route in body["routes"] for cp in route["checkpoints"]]


def known_share(body: dict[str, Any]) -> float:
    cps = all_checkpoints(body)
    known = sum(1 for cp in cps if cp["risk_level"] != "unknown")
    return known / len(cps)


# ---------------------------------------------------------------- pure assembly


def test_providers_are_distinct_display_names_in_a_fixed_order():
    meta = forecast_meta(
        planned_at=RECORDED_NOW,
        depart_utc=RECORDED_NOW,
        used=[
            series("fixture", RECORDED_NOW),
            series("open-meteo", RECORDED_NOW),
            series("nws", RECORDED_NOW),
            series("open-meteo", RECORDED_NOW),
        ],
        checkpoints=[checkpoint("low")],
        stale_after_s=3600,
    )
    assert meta.providers == ["NWS", "Open-Meteo", "Fixture"]


def test_an_unlisted_provider_keeps_its_name_after_the_listed_ones():
    meta = forecast_meta(
        planned_at=RECORDED_NOW,
        depart_utc=RECORDED_NOW,
        used=[series("fake", RECORDED_NOW), series("open-meteo", RECORDED_NOW)],
        checkpoints=[],
        stale_after_s=3600,
    )
    assert meta.providers == ["Open-Meteo", "fake"]


def test_updated_at_is_the_oldest_series_and_stale_at_adds_the_threshold():
    oldest = RECORDED_NOW - timedelta(hours=3)
    meta = forecast_meta(
        planned_at=RECORDED_NOW,
        depart_utc=RECORDED_NOW,
        used=[series("nws", oldest + timedelta(minutes=5)), series("open-meteo", oldest)],
        checkpoints=[checkpoint("low")],
        stale_after_s=1800,
    )
    assert meta.updated_at == oldest
    assert meta.stale_at == oldest + timedelta(minutes=30)


def test_coverage_counts_only_checkpoints_with_a_known_risk_level():
    levels: list[CheckpointRiskLevel] = ["low", "unknown", "high", "unknown", "severe"]
    meta = forecast_meta(
        planned_at=RECORDED_NOW,
        depart_utc=RECORDED_NOW,
        used=[series("nws", RECORDED_NOW)],
        checkpoints=[checkpoint(level) for level in levels],
        stale_after_s=3600,
    )
    assert meta.coverage == pytest.approx(3 / 5)


def test_nothing_used_gives_empty_providers_null_times_and_zero_coverage():
    meta = forecast_meta(
        planned_at=RECORDED_NOW,
        depart_utc=RECORDED_NOW,
        used=[],
        checkpoints=[checkpoint("unknown"), checkpoint("unknown")],
        stale_after_s=3600,
    )
    assert meta.planned_at == RECORDED_NOW
    assert (meta.providers, meta.updated_at, meta.stale_at, meta.coverage) == ([], None, None, 0)


def test_no_checkpoints_is_zero_coverage():
    meta = forecast_meta(
        planned_at=RECORDED_NOW,
        depart_utc=RECORDED_NOW,
        used=[],
        checkpoints=[],
        stale_after_s=3600,
    )
    assert meta.coverage == 0


@pytest.mark.parametrize(
    ("depart_offset", "replay"),
    [
        (timedelta(seconds=-1), True),
        (timedelta(days=-29), True),
        (timedelta(0), False),
        (timedelta(days=7), False),
    ],
)
def test_replay_is_true_only_when_the_departure_had_passed(depart_offset, replay):
    meta = forecast_meta(
        planned_at=RECORDED_NOW,
        depart_utc=RECORDED_NOW + depart_offset,
        used=[],
        checkpoints=[],
        stale_after_s=3600,
    )
    assert meta.replay is replay


def test_times_are_utc():
    chicago = datetime(2026, 12, 3, 6, 0, tzinfo=ZoneInfo("America/Chicago"))
    meta = forecast_meta(
        planned_at=chicago,
        depart_utc=chicago,
        used=[series("nws", chicago)],
        checkpoints=[checkpoint("low")],
        stale_after_s=60,
    )
    assert meta.planned_at.utcoffset() == timedelta(0)
    assert meta.updated_at is not None and meta.updated_at.utcoffset() == timedelta(0)
    assert meta.planned_at == chicago


# ---------------------------------------------------------------- Trip plans


@pytest.fixture
def post_plan(client):
    def post(weather: Any) -> dict[str, Any]:
        with use_providers(routing=routing_fixture(), weather=weather):
            response = client.post("/api/plan", plan_request(), content_type="application/json")
        assert response.status_code == 200, response.content
        body: dict[str, Any] = response.json()
        return body

    return post


def test_a_fixture_trip_plan_reports_its_forecast_source(post_plan):
    with time_machine.travel(RECORDED_NOW, tick=False):
        body = post_plan(weather_fixture(WOODRIDGE_DENVER))

    forecast = body["forecast"]
    assert utc(forecast["planned_at"]) == RECORDED_NOW
    assert forecast["providers"] == ["Fixture"]
    # The fixture forecast is "fetched" when the plan is built.
    assert utc(forecast["updated_at"]) == RECORDED_NOW
    assert utc(forecast["stale_at"]) == RECORDED_NOW + timedelta(hours=3)
    assert forecast["coverage"] == pytest.approx(known_share(body))
    assert forecast["coverage"] == 1


def test_a_future_departure_is_not_a_replay(post_plan):
    with time_machine.travel(RECORDED_NOW, tick=False):
        body = post_plan(weather_fixture(WOODRIDGE_DENVER))

    assert body["forecast"]["replay"] is False


@pytest.mark.parametrize("departure_local", ["2026-12-02T08:00", "2026-11-05T08:00"])
def test_a_past_departure_plans_with_fixture_providers_and_is_a_replay(client, departure_local):
    with (
        time_machine.travel(RECORDED_NOW, tick=False),
        use_providers(routing=routing_fixture(), weather=weather_fixture(WOODRIDGE_DENVER)),
    ):
        response = client.post(
            "/api/plan",
            plan_request(departure_local=departure_local),
            content_type="application/json",
        )

    assert response.status_code == 200, response.content
    body = response.json()
    assert body["forecast"]["replay"] is True
    first = body["routes"][0]
    # The Route is anchored at the requested departure, not at "now".
    assert utc(first["checkpoints"][0]["eta_utc"]) == datetime.fromisoformat(
        departure_local
    ).replace(tzinfo=ZoneInfo("America/Chicago"))
    arrival = utc(first["eta_utc"])
    assert arrival is not None and arrival > datetime.fromisoformat(departure_local).replace(
        tzinfo=ZoneInfo("America/Chicago")
    )


def test_the_stale_threshold_comes_from_settings(post_plan, settings):
    settings.FORECAST_STALE_AFTER_S = 900
    with time_machine.travel(RECORDED_NOW, tick=False):
        body = post_plan(weather_fixture(WOODRIDGE_DENVER))

    assert utc(body["forecast"]["stale_at"]) == RECORDED_NOW + timedelta(minutes=15)


def test_a_cached_open_meteo_forecast_is_never_older_than_stale(settings):
    # Otherwise a plan could be stale the moment it is built, and Update forecast would get
    # the same cached hours back.
    assert OPEN_METEO_CACHE_TTL_S <= settings.FORECAST_STALE_AFTER_S


def test_planned_at_is_the_injected_now():
    planned = RECORDED_NOW + timedelta(minutes=7)
    req = PlanRequest.model_validate(plan_request())
    with (
        time_machine.travel(RECORDED_NOW, tick=False),
        use_providers(routing=routing_fixture(), weather=weather_fixture(WOODRIDGE_DENVER)),
    ):
        plan = asyncio.run(build_trip_plan(req, now=planned))

    assert plan.forecast.planned_at == planned
    assert plan.forecast.updated_at == RECORDED_NOW


def test_a_rebuild_is_stamped_when_it_is_built():
    req = PlanRequest.model_validate(plan_request())
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WOODRIDGE_DENVER)):
        with time_machine.travel(RECORDED_NOW, tick=False):
            plan = asyncio.run(build_trip_plan(req))
        later = RECORDED_NOW + timedelta(hours=2)
        with time_machine.travel(later, tick=False):
            rebuilt = asyncio.run(rebuild_trip_plan(plan.plan_id))

    assert plan.forecast.planned_at == RECORDED_NOW
    assert rebuilt.plan_id == plan.plan_id
    assert rebuilt.forecast.planned_at == later


def test_a_partial_weather_failure_lowers_coverage(post_plan):
    # Open-Meteo is down and NWS cannot serve North Platte's grid (LBF).
    nws = NwsReplay(failing_grids={"LBF/68,39"})
    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        body = post_plan(FailoverWeatherProvider(OpenMeteoDown().provider(), nws.provider()))

    forecast = body["forecast"]
    cps = all_checkpoints(body)
    unknown = [cp for cp in cps if cp["risk_level"] == "unknown"]
    assert unknown and len(unknown) < len(cps)
    assert 0 < forecast["coverage"] < 1
    assert forecast["coverage"] == pytest.approx((len(cps) - len(unknown)) / len(cps))
    assert forecast["providers"] == ["NWS"]
    # The oldest of the grids actually used (LOT and BOU), from NWS's issue times.
    assert utc(forecast["updated_at"]) == min(LOT_ISSUED, BOU_ISSUED)
    assert utc(forecast["stale_at"]) == min(LOT_ISSUED, BOU_ISSUED) + timedelta(hours=3)
    assert utc(forecast["planned_at"]) == NWS_RECORDED_AT


def test_an_nws_trip_plan_reports_the_oldest_issue_time(post_plan):
    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        body = post_plan(
            FailoverWeatherProvider(OpenMeteoDown().provider(), NwsReplay().provider())
        )

    assert body["forecast"]["coverage"] == 1
    assert utc(body["forecast"]["updated_at"]) == min(LOT_ISSUED, LBF_ISSUED, BOU_ISSUED)


def test_an_all_unknown_trip_plan_has_no_forecast_source(post_plan):
    nws = NwsReplay(failing_grids=set(GRID_FIXTURES))
    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        body = post_plan(FailoverWeatherProvider(OpenMeteoDown().provider(), nws.provider()))

    assert all(cp["risk_level"] == "unknown" for cp in all_checkpoints(body))
    assert body["forecast"] == {
        "planned_at": body["forecast"]["planned_at"],
        "providers": [],
        "updated_at": None,
        "stale_at": None,
        "coverage": 0,
        "replay": False,
    }
    assert utc(body["forecast"]["planned_at"]) == NWS_RECORDED_AT


def test_a_trip_plan_without_weather_still_has_planned_at(post_plan):
    with time_machine.travel(RECORDED_NOW, tick=False):
        body = post_plan(weather_fixture())

    forecast = body["forecast"]
    assert utc(forecast["planned_at"]) == RECORDED_NOW
    assert (forecast["providers"], forecast["updated_at"], forecast["coverage"]) == ([], None, 0)
