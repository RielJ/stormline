"""Provider registry: picks fixture or live implementations from settings.

Tests override any provider with `core.testing.use_providers(...)`. Weather is chosen by
`weather.forecast`, which reads `overrides.weather` and owns the per-use policy.
"""

from pathlib import Path

from django.conf import settings

from geocoding.providers.base import GeocodeProvider
from routing.providers.base import RoutingProvider
from weather.providers.base import WeatherProvider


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


def geocode_provider() -> GeocodeProvider:
    if overrides.geocode is not None:
        return overrides.geocode
    if settings.GEOCODE_PROVIDER == "live":
        from geocoding.service import live_geocode_provider

        return live_geocode_provider()
    from geocoding.service import fixture_geocode_provider

    return fixture_geocode_provider(Path(settings.GEOCODE_FIXTURE_DIR))
