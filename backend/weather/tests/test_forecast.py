"""The Forecast module's interface: which source each use gets and what failure means.

Live sources are replaced with fakes at `weather.forecast`'s seam (the Open-Meteo and NWS
adapter classes), so these tests check the policy, not HTTP.
"""

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from core.testing import use_providers
from routing.schemas import LatLon
from weather import forecast as forecast_module
from weather.forecast import Forecast, Scenario, Use, forecast
from weather.providers.base import WeatherError
from weather.providers.open_meteo import MINUTELY_WAIT_S
from weather.schemas import HourlySeries

DEPART = datetime(2026, 12, 3, 14, tzinfo=UTC)
START, END = DEPART, DEPART + timedelta(hours=49)
STERLING_CO = LatLon(lat=40.62, lon=-103.21)  # on I-76, in the recorded storm


def series(provider: str) -> HourlySeries:
    return HourlySeries(
        times=[int(DEPART.timestamp())],
        wind_mph=[5.0],
        gust_mph=[None],
        rain_in=[0.0],
        showers_in=[0.0],
        snowfall_in=[0.0],
        provider=provider,
    )


def grid(n: int) -> list[LatLon]:
    return [LatLon(lat=40.0 + i * 0.01, lon=-100.0) for i in range(n)]


class FakeSource:
    """Answers `series(name)` for every point; raises WeatherError for any batch that
    contains a point in `failing`, or for every call when `down`."""

    def __init__(
        self, name: str, *, down: bool = False, failing: frozenset[LatLon] = frozenset()
    ) -> None:
        self.name = name
        self.down = down
        self.failing = failing
        self.calls: list[list[LatLon]] = []

    async def hourly(
        self,
        points: list[LatLon],
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> list[HourlySeries | None]:
        self.calls.append(points)
        if self.down or any(p in self.failing for p in points):
            raise WeatherError(f"{self.name} is down")
        return [series(self.name) for _ in points]


class LiveFakes:
    """Stands in for the Open-Meteo and NWS adapter classes; records what was built."""

    def __init__(
        self,
        *,
        open_meteo_down: bool = False,
        nws_down: bool = False,
        failing: frozenset[LatLon] = frozenset(),
    ) -> None:
        self.open_meteo: list[tuple[FakeSource, dict[str, Any]]] = []
        self.nws: list[FakeSource] = []
        self._open_meteo_down = open_meteo_down
        self._nws_down = nws_down
        self._failing = failing

    def open_meteo_class(self, **kwargs: Any) -> FakeSource:
        source = FakeSource("open-meteo", down=self._open_meteo_down, failing=self._failing)
        self.open_meteo.append((source, kwargs))
        return source

    def nws_class(self) -> FakeSource:
        source = FakeSource("nws", down=self._nws_down)
        self.nws.append(source)
        return source

    def install(self, monkeypatch: pytest.MonkeyPatch) -> "LiveFakes":
        monkeypatch.setattr(forecast_module, "OpenMeteoWeatherProvider", self.open_meteo_class)
        monkeypatch.setattr(forecast_module, "NwsWeatherProvider", self.nws_class)
        return self

    def nws_calls(self) -> list[list[LatLon]]:
        return [call for source in self.nws for call in source.calls]


@pytest.fixture
def live(settings):
    settings.WEATHER_PROVIDER = "live"
    return settings


def run(points: list[LatLon], use: Use, scenario: Scenario = "live") -> Forecast:
    return asyncio.run(
        forecast(
            points, use=use, scenario=scenario, depart_utc=DEPART, start_utc=START, end_utc=END
        )
    )


# ---------------------------------------------------------------- Heatmap


def test_one_failed_heatmap_batch_of_three_leaves_only_its_cells_unknown(live, monkeypatch):
    points = grid(250)
    fakes = LiveFakes(failing=frozenset({points[150]})).install(monkeypatch)

    got = run(points, "heatmap")

    [(open_meteo, kwargs)] = fakes.open_meteo
    assert [len(call) for call in open_meteo.calls] == [100, 100, 50]
    assert all(s is not None and s.provider == "open-meteo" for s in got.series[:100])
    assert got.series[100:200] == [None] * 100
    assert all(s is not None for s in got.series[200:])
    assert (got.report.batches, got.report.failed) == (3, 1)
    assert not got.report.complete and not got.report.all_failed
    # Never NWS for the Heatmap, and Open-Meteo waits out a minutely 429 once.
    assert fakes.nws_calls() == []
    assert kwargs["rate_limit_wait_s"] == MINUTELY_WAIT_S


def test_every_heatmap_batch_failing_is_reported_and_nws_is_not_asked(live, monkeypatch):
    fakes = LiveFakes(open_meteo_down=True).install(monkeypatch)

    got = run(grid(250), "heatmap")

    assert got.series == [None] * 250
    assert got.report.all_failed
    assert fakes.nws_calls() == []


def test_a_complete_heatmap_is_reported_complete(live, monkeypatch):
    LiveFakes().install(monkeypatch)

    got = run(grid(120), "heatmap")

    assert got.report.complete and (got.report.batches, got.report.failed) == (2, 0)
    assert got.source == "open-meteo"


def test_no_heatmap_cells_is_no_call_and_not_a_failure(live, monkeypatch):
    fakes = LiveFakes(open_meteo_down=True).install(monkeypatch)

    got = run([], "heatmap")

    assert got.series == []
    assert got.report.complete and not got.report.all_failed
    assert all(source.calls == [] for source, _ in fakes.open_meteo)


def test_a_test_override_is_batched_for_the_heatmap_too():
    points = grid(250)
    override = FakeSource("override", failing=frozenset({points[0]}))
    with use_providers(weather=override):
        got = run(points, "heatmap")

    assert [len(call) for call in override.calls] == [100, 100, 50]
    assert got.series[:100] == [None] * 100
    assert (got.report.batches, got.report.failed) == (3, 1)


# ---------------------------------------------------------------- Checkpoints


def test_checkpoints_fall_over_to_nws_on_a_weather_error(live, monkeypatch):
    points = grid(150)
    fakes = LiveFakes(open_meteo_down=True).install(monkeypatch)

    got = run(points, "checkpoints")

    [(open_meteo, kwargs)] = fakes.open_meteo
    # One call for the whole set, to Open-Meteo first, then the same points to NWS.
    assert open_meteo.calls == [points]
    assert fakes.nws_calls() == [points]
    assert all(s is not None and s.provider == "nws" for s in got.series)
    assert got.report.complete
    # Checkpoints never wait out a 429.
    assert kwargs["rate_limit_wait_s"] is None


def test_checkpoints_do_not_ask_nws_when_open_meteo_answers(live, monkeypatch):
    fakes = LiveFakes().install(monkeypatch)

    got = run(grid(3), "checkpoints")

    assert all(s is not None and s.provider == "open-meteo" for s in got.series)
    assert fakes.nws_calls() == []


def test_when_nws_fails_too_every_checkpoint_is_unknown(live, monkeypatch):
    LiveFakes(open_meteo_down=True, nws_down=True).install(monkeypatch)

    got = run(grid(150), "checkpoints")

    assert got.series == [None] * 150
    assert (got.report.batches, got.report.failed) == (1, 1)
    assert got.report.all_failed


def test_a_checkpoint_override_is_used_as_is_without_nws(live, monkeypatch):
    fakes = LiveFakes().install(monkeypatch)
    override = FakeSource("override", down=True)
    with use_providers(weather=override):
        got = run(grid(3), "checkpoints")

    assert override.calls == [grid(3)]
    assert got.series == [None] * 3
    assert fakes.open_meteo == [] and fakes.nws == []


def test_an_error_that_is_not_a_weather_error_reaches_the_caller():
    class Broken(FakeSource):
        async def hourly(self, points, start_utc=None, end_utc=None):
            raise RuntimeError("bug")

    with use_providers(weather=Broken("broken")), pytest.raises(RuntimeError, match="bug"):
        run(grid(3), "checkpoints")


# ---------------------------------------------------------------- Stress scenario


@pytest.mark.parametrize("use", ["checkpoints", "heatmap"])
def test_the_stress_scenario_beats_a_test_override(live, monkeypatch, use):
    fakes = LiveFakes().install(monkeypatch)
    override = FakeSource("override")
    with use_providers(weather=override):
        got = run([STERLING_CO], use, scenario="stress")

    [storm] = got.series
    assert storm is not None and storm.provider == "stress"
    assert got.source == "stress"
    assert override.calls == []
    assert fakes.open_meteo == [] and fakes.nws == []
