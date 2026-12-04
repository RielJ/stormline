"""Open-Meteo to NWS failover (ADR-0002) and the provider registry that wires it."""

import asyncio
from datetime import UTC, datetime

import httpx
import pytest
import time_machine

from core import cache
from core.testing import use_providers, weather_fixture
from routing.schemas import LatLon
from weather.forecast import weather_source
from weather.providers.base import WeatherError, WeatherProvider
from weather.providers.failover import FailoverWeatherProvider
from weather.providers.nws import NwsWeatherProvider
from weather.providers.open_meteo import OpenMeteoWeatherProvider
from weather.providers.stress import StressWeatherProvider
from weather.schemas import HourlySeries
from weather.tests.nws_replay import NWS_RECORDED_AT, NwsReplay

POINTS = [LatLon(lat=41.747, lon=-88.0503), LatLon(lat=39.7392, lon=-104.9903)]
SERIES = HourlySeries(
    times=[0], wind_mph=[1.0], gust_mph=[None], rain_in=[0.0], showers_in=[0.0], snowfall_in=[0.0]
)


class Fake:
    def __init__(self, name: str, result: list[HourlySeries | None] | None = None) -> None:
        self.name = name
        self.result = result
        self.calls: list[tuple[list[LatLon], datetime | None, datetime | None]] = []

    async def hourly(self, points, start_utc=None, end_utc=None):
        self.calls.append((points, start_utc, end_utc))
        if self.result is None:
            raise WeatherError(f"{self.name} is down")
        return self.result


@pytest.fixture(autouse=True)
def frozen_clean_cache():
    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        cache.clear()
        yield
        cache.clear()


def run(
    provider: WeatherProvider,
    points: list[LatLon] = POINTS,
    start: datetime | None = None,
    end: datetime | None = None,
) -> list[HourlySeries | None]:
    return asyncio.run(provider.hourly(points, start, end))


def test_the_fallback_is_not_called_when_the_primary_answers():
    primary, fallback = Fake("primary", [SERIES, None]), Fake("fallback", [SERIES, SERIES])

    assert run(FailoverWeatherProvider(primary, fallback)) == [SERIES, None]
    assert fallback.calls == []


def test_a_weather_error_falls_over_with_the_same_points_and_window():
    start, end = datetime(2026, 12, 3, 13, tzinfo=UTC), datetime(2026, 12, 4, tzinfo=UTC)
    primary, fallback = Fake("primary"), Fake("fallback", [SERIES, None])

    assert run(FailoverWeatherProvider(primary, fallback), start=start, end=end) == [SERIES, None]
    assert fallback.calls == [(POINTS, start, end)]


def test_when_both_fail_the_error_reaches_the_caller():
    with pytest.raises(WeatherError, match="fallback is down"):
        run(FailoverWeatherProvider(Fake("primary"), Fake("fallback")))


async def _no_sleep(_: float) -> None:
    return None


def test_open_meteo_giving_up_falls_over_to_nws():
    om_requests: list[httpx.Request] = []

    def open_meteo_down(request: httpx.Request) -> httpx.Response:
        om_requests.append(request)
        return httpx.Response(503, json={"error": True, "reason": "down"})

    replay = NwsReplay()
    provider = FailoverWeatherProvider(
        OpenMeteoWeatherProvider(
            "https://om.example.test",
            transport=httpx.MockTransport(open_meteo_down),
            sleep=_no_sleep,
        ),
        replay.provider(),
    )
    woodridge, denver = run(provider)

    assert len(om_requests) == 4  # the first try and 3 retries
    assert woodridge is not None and woodridge.provider == "nws"
    assert denver is not None and denver.provider == "nws"
    assert sorted(replay.grid_paths()) == ["/gridpoints/BOU/63,62", "/gridpoints/LOT/62,66"]


# ---------------------------------------------------------------- registry


def test_the_live_checkpoint_provider_is_open_meteo_then_nws(settings):
    settings.WEATHER_PROVIDER = "live"
    settings.OPEN_METEO_BASE_URL = "https://proxy.example.test/"
    provider = weather_source("checkpoints", "live")

    assert isinstance(provider, FailoverWeatherProvider)
    assert isinstance(provider.primary, OpenMeteoWeatherProvider)
    assert provider.primary.base_url == "https://proxy.example.test"
    assert isinstance(provider.fallback, NwsWeatherProvider)
    assert provider.fallback.base_url == "https://api.weather.gov"


def test_the_live_heatmap_provider_is_open_meteo_only(settings):
    settings.WEATHER_PROVIDER = "live"
    provider = weather_source("heatmap", "live")

    assert isinstance(provider, OpenMeteoWeatherProvider)


def test_fixture_mode_overrides_and_stress_are_unchanged(settings):
    settings.WEATHER_PROVIDER = "fixture"
    assert weather_source("checkpoints", "live").name == "fixture"
    assert weather_source("heatmap", "live").name == "fixture"

    depart = datetime(2026, 12, 3, 14, tzinfo=UTC)
    settings.WEATHER_PROVIDER = "live"
    assert isinstance(weather_source("checkpoints", "stress", depart), StressWeatherProvider)
    assert isinstance(weather_source("heatmap", "stress", depart), StressWeatherProvider)

    override = weather_fixture()
    with use_providers(weather=override):
        assert weather_source("checkpoints", "live") is override
        assert weather_source("heatmap", "live") is override
