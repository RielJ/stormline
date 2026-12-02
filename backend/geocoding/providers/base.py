"""GeocodeProvider interface."""

from typing import Protocol

from geocoding.schemas import Suggestion


class GeocodeError(Exception):
    """The provider failed, timed out or rate-limited; the caller may fail over."""


class GeocodeProvider(Protocol):
    name: str

    async def suggest(self, q: str, limit: int = 5) -> list[Suggestion]:
        """Place suggestions for `q`, limited to the US and Canada."""
        ...
