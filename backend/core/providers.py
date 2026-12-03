"""Provider registry: picks fixture or live implementations from settings.

Tests override any provider with `core.testing.use_providers(...)`.
"""

from datetime import datetime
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


def weather_provider(
    scenario: Scenario = "live", depart_utc: datetime | None = None
) -> WeatherProvider:
    """The WeatherProvider for a scenario.

    The Stress scenario always replays the recorded storm, moved so that it meets the Trip
    leaving at `depart_utc` (required for it), whatever WEATHER_PROVIDER or a test override
    says: it is a fixed recording, offline and the same everywhere. The live scenario reads
    the settings: live is Open-Meteo, falling over to NWS once Open-Meteo has given up
    (ADR-0002); NWS is for Checkpoints only, see `heatmap_weather_provider`."""
    if scenario != "stress" and overrides.weather is None and settings.WEATHER_PROVIDER == "live":
        from weather.providers.failover import FailoverWeatherProvider
        from weather.providers.nws import NwsWeatherProvider

        return FailoverWeatherProvider(_primary_weather_provider(), NwsWeatherProvider())
    return _primary_weather_provider(scenario, depart_utc)


def heatmap_weather_provider(
    scenario: Scenario = "live", depart_utc: datetime | None = None
) -> WeatherProvider:
    """The WeatherProvider for Heatmap cells: the primary source only. The NWS fallback
    (ticket 10) is for Checkpoints; it must never be added here, because a fallback for
    400 cells would spend its quota on a map layer (decided with the user, ticket 11).

    Live, it waits out Open-Meteo's per-minute limit once (ticket 15): the Heatmap loads
    in the background, so a minute's wait beats grey cells. Checkpoints never wait."""
    return _primary_weather_provider(scenario, depart_utc, heatmap=True)


def _primary_weather_provider(
    scenario: Scenario = "live", depart_utc: datetime | None = None, *, heatmap: bool = False
) -> WeatherProvider:
    """The Stress recording, a test override, Open-Meteo (live) or the fixture."""
    if scenario == "stress":
        if depart_utc is None:
            raise ValueError("the Stress scenario needs the Departure time")
        from weather.providers.stress import StressWeatherProvider

        return StressWeatherProvider(depart_utc=depart_utc)
    if overrides.weather is not None:
        return overrides.weather
    if settings.WEATHER_PROVIDER == "live":
        from weather.providers.open_meteo import MINUTELY_WAIT_S, OpenMeteoWeatherProvider

        return OpenMeteoWeatherProvider(
            base_url=settings.OPEN_METEO_BASE_URL,
            rate_limit_wait_s=MINUTELY_WAIT_S if heatmap else None,
        )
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
