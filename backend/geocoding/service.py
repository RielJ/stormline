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
from geocoding.providers.base import GeocodeError, GeocodeProvider, NotRecorded
from geocoding.providers.fixture import FixtureGeocodeProvider
from geocoding.providers.photon import (
    PhotonGeocodeProvider,
    parse_photon,
    parse_photon_reverse,
)
from geocoding.providers.tomtom_search import (
    TomTomSearchProvider,
    parse_tomtom_reverse,
    parse_tomtom_search,
)
from geocoding.schemas import Suggestion

logger = logging.getLogger("providers")

PRIMARY_TIMEOUT_S = 1.5
# A map click is a one-off, so it waits longer for free Photon (whose reverse takes about
# 1.2 to 1.5 s) before spending a TomTom call.
REVERSE_TIMEOUT_S = 3.0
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
        reverse_timeout_s: float = REVERSE_TIMEOUT_S,
    ) -> None:
        self.primary = primary
        self.fallback = fallback
        self.primary_timeout_s = primary_timeout_s
        self.reverse_timeout_s = reverse_timeout_s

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

    async def reverse(self, lat: float, lon: float) -> Suggestion | None:
        """Primary first. Its None (no street near) is an answer: TomTom is not asked."""
        try:
            return await asyncio.wait_for(
                self.primary.reverse(lat, lon), timeout=self.reverse_timeout_s
            )
        except TimeoutError:
            reason = f"slower than {self.reverse_timeout_s:g} s"
        except NotRecorded:
            raise
        except GeocodeError as exc:
            reason = str(exc)
        logger.warning(
            "reverse geocode failover from %s to %s: %s",
            self.primary.name,
            self.fallback.name,
            reason,
        )
        try:
            return await self.fallback.reverse(lat, lon)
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
        FixtureGeocodeProvider(
            fixture_dir / "photon", parse=parse_photon, parse_reverse=parse_photon_reverse
        ),
        FixtureGeocodeProvider(
            fixture_dir / "tomtom_search",
            parse=parse_tomtom_search,
            parse_reverse=parse_tomtom_reverse,
        ),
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


async def reverse_place(lat: float, lon: float) -> Suggestion | None:
    """The nearest drivable street to a point picked on the map, or None when none is near.

    Cached for 24 hours per point rounded to 3 decimals (about 100 m), so clicking the same
    spot again costs nothing. Raises GeocodeError when every provider failed.
    """
    lat, lon = round(lat, 3), round(lon, 3)
    provider = providers.geocode_provider()

    async def fetch() -> dict[str, object] | None:
        found = await provider.reverse(lat, lon)
        return found.model_dump() if found and found.country in COUNTRIES else None

    body, _ = await cached(
        cache_key("geocode-reverse", provider.name, lat, lon), CACHE_TTL_S, fetch
    )
    return Suggestion.model_validate(body) if body else None
