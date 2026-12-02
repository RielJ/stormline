"""Provider registry: picks fixture or live implementations from settings.

Tests override any provider with `core.testing.use_providers(...)`.
"""

from pathlib import Path
from typing import Literal

from django.conf import settings

from geocoding.providers.base import GeocodeProvider
from routing.providers.base import RoutingProvider
from weather.providers.base import WeatherProvider

Scenario = Literal["live", "stress"]


class Overrides:
    """Set by core.testing.use_providers; None means "use settings"."""

    routing: RoutingProvider | None = None
    weather: WeatherProvider | None = None
    geocode: GeocodeProvider | None = None


overrides = Overrides()


def routing_provider() -> RoutingProvider:
    if overrides.routing is not None:
        return overrides.routing
    if settings.ROUTING_PROVIDER == "live":
        from routing.providers.tomtom import TomTomRoutingProvider

        return TomTomRoutingProvider(api_key=settings.TOMTOM_API_KEY)
    from routing.providers.fixture import FixtureRoutingProvider

    return FixtureRoutingProvider(fixture_dir=Path(settings.ROUTING_FIXTURE_DIR))


def weather_provider(scenario: Scenario = "live") -> WeatherProvider:
    """The WeatherProvider for a scenario. The Stress scenario (wave 2) will return a
    fixture provider that shifts a recorded storm; until then both scenarios use settings."""
    if overrides.weather is not None:
        return overrides.weather
    if settings.WEATHER_PROVIDER == "live":
        from weather.providers.open_meteo import OpenMeteoWeatherProvider

        return OpenMeteoWeatherProvider(base_url=settings.OPEN_METEO_BASE_URL)
    from weather.providers.fixture import FixtureWeatherProvider

    path = settings.WEATHER_FIXTURE_PATH
    return FixtureWeatherProvider(path=Path(path) if path else None)


def geocode_provider() -> GeocodeProvider:
    if overrides.geocode is not None:
        return overrides.geocode
    if settings.GEOCODE_PROVIDER == "live":
        from geocoding.service import live_geocode_provider

        return live_geocode_provider()
    from geocoding.service import fixture_geocode_provider

    return fixture_geocode_provider(Path(settings.GEOCODE_FIXTURE_DIR))
