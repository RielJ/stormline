"""Geocoding service: Photon first, TomTom Search on failover, cached for 24 hours.

    suggestions = await suggest_places("woodridge")

`suggest_places` asks the registry's GeocodeProvider (`core.providers.geocode_provider`).
In live mode that is a `FailoverGeocodeProvider`: Photon gets `PRIMARY_TIMEOUT_S`; when it
is slower, errors or rate-limits, TomTom Search answers instead. When both fail,
`GeocodeError` reaches the caller and nothing is cached.
"""

import asyncio
import logging
import time
from pathlib import Path

from django.conf import settings
from pydantic import TypeAdapter

from core import providers
from core.cache import cache_key, cached
from core.http import log_provider_call
from geocoding.providers.base import GeocodeError, GeocodeProvider
from geocoding.providers.fixture import FixtureGeocodeProvider
from geocoding.providers.photon import PhotonGeocodeProvider, parse_photon
from geocoding.providers.tomtom_search import TomTomSearchProvider, parse_tomtom_search
from geocoding.schemas import Suggestion

logger = logging.getLogger("providers")

PRIMARY_TIMEOUT_S = 1.5
CACHE_TTL_S = 24 * 3600
COUNTRIES = frozenset({"US", "CA"})

_suggestions = TypeAdapter(list[Suggestion])


class FailoverGeocodeProvider:
    """Ask `primary` with a time limit; on GeocodeError or timeout, ask `fallback`."""

    name = "failover"

    def __init__(
        self,
        primary: GeocodeProvider,
        fallback: GeocodeProvider,
        *,
        primary_timeout_s: float = PRIMARY_TIMEOUT_S,
    ) -> None:
        self.primary = primary
        self.fallback = fallback
        self.primary_timeout_s = primary_timeout_s

    async def suggest(self, q: str, limit: int = 5) -> list[Suggestion]:
        try:
            return await asyncio.wait_for(
                self.primary.suggest(q, limit), timeout=self.primary_timeout_s
            )
        except TimeoutError:
            reason = f"slower than {self.primary_timeout_s:g} s"
        except GeocodeError as exc:
            reason = str(exc)
        logger.warning(
            "geocode failover from %s to %s: %s", self.primary.name, self.fallback.name, reason
        )
        try:
            return await self.fallback.suggest(q, limit)
        except GeocodeError as exc:
            raise GeocodeError(
                f"{self.primary.name} and {self.fallback.name} both failed: {exc}"
            ) from exc


def live_geocode_provider() -> GeocodeProvider:
    return FailoverGeocodeProvider(
        PhotonGeocodeProvider(settings.PHOTON_BASE_URL),
        TomTomSearchProvider(settings.TOMTOM_API_KEY),
    )


def fixture_geocode_provider(fixture_dir: Path) -> GeocodeProvider:
    """Fixture mode: the live failover over the recorded Photon and TomTom Search responses."""
    return FailoverGeocodeProvider(
        FixtureGeocodeProvider(fixture_dir / "photon", parse=parse_photon),
        FixtureGeocodeProvider(fixture_dir / "tomtom_search", parse=parse_tomtom_search),
    )


def normalize_query(q: str) -> str:
    return " ".join(q.split()).lower()


async def suggest_places(q: str, limit: int = 5) -> list[Suggestion]:
    """Suggestions for `q` in the US and Canada; cached for 24 hours per normalized query.

    Raises GeocodeError when every provider failed.
    """
    query = normalize_query(q)
    provider = providers.geocode_provider()

    async def fetch() -> list[dict[str, object]]:
        found = await provider.suggest(query, limit)
        return [s.model_dump() for s in found if s.country in COUNTRIES][:limit]

    started = time.perf_counter()
    body, hit = await cached(cache_key("geocode", provider.name, query, limit), CACHE_TTL_S, fetch)
    if hit:
        log_provider_call(
            "geocode",
            status="cached",
            latency_ms=(time.perf_counter() - started) * 1000,
            cache_hit=True,
        )
    return _suggestions.validate_python(body)
