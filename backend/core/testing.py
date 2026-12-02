"""Test helpers shared by every feature's tests.

    from core.testing import use_providers, routing_fixture

    def test_plan(client):
        with use_providers(routing=routing_fixture()):
            response = client.post("/api/plan", ...)

`use_providers` swaps the registry's providers for the duration of the block and clears
the provider cache on entry and exit, so recorded responses never leak between tests.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from django.conf import settings

from core import cache
from core.providers import overrides
from geocoding.providers.base import GeocodeProvider
from geocoding.providers.fixture import FixtureGeocodeProvider
from routing.providers.base import RoutingProvider
from routing.providers.fixture import FixtureRoutingProvider
from weather.providers.base import WeatherProvider
from weather.providers.fixture import FixtureWeatherProvider


@contextmanager
def use_providers(
    *,
    routing: RoutingProvider | None = None,
    weather: WeatherProvider | None = None,
    geocode: GeocodeProvider | None = None,
) -> Iterator[None]:
    saved = (overrides.routing, overrides.weather, overrides.geocode)
    overrides.routing = routing
    overrides.weather = weather
    overrides.geocode = geocode
    cache.clear()
    try:
        yield
    finally:
        overrides.routing, overrides.weather, overrides.geocode = saved
        cache.clear()


def routing_fixture(fixture_dir: Path | None = None) -> FixtureRoutingProvider:
    return FixtureRoutingProvider(fixture_dir=fixture_dir or Path(settings.ROUTING_FIXTURE_DIR))


def weather_fixture(path: Path | None = None) -> FixtureWeatherProvider:
    return FixtureWeatherProvider(path=path)


def geocode_fixture(fixture_dir: Path | None = None) -> FixtureGeocodeProvider:
    return FixtureGeocodeProvider(fixture_dir=fixture_dir or Path(settings.GEOCODE_FIXTURE_DIR))


RECORDED_NOW = datetime(2026, 12, 3, 12, 0, tzinfo=UTC)
"""A frozen "now" two hours before the recorded departure."""


def plan_request(**overrides_: Any) -> dict[str, Any]:
    """A valid POST /api/plan body for the Woodridge -> Denver Demo preset.

    The departure matches the recorded fixtures (departAt 2026-12-03T14:00:00Z, 08:00 in
    America/Chicago). Freeze the clock before it with time_machine, e.g. RECORDED_NOW.
    """
    body: dict[str, Any] = {
        "origin": {"label": "Woodridge, IL", "lat": 41.7470, "lon": -88.0503},
        "destination": {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
        "departure_local": "2026-12-03T08:00",
        "load_lb": 42000,
        "interval_mi": 25,
        "hos": True,
        "scenario": "live",
    }
    body.update(overrides_)
    return body
