"""GeocodeProvider interface."""

from typing import Protocol

from geocoding.schemas import Suggestion


class GeocodeError(Exception):
    """The provider failed, timed out or rate-limited; the caller may fail over."""


class NotRecorded(GeocodeError):
    """Fixture mode has no recorded response for this request.

    Not the same as a provider answering "nothing here": the real service was never asked.
    Failover does not help (every fixture provider replays the same recordings).
    """


class GeocodeProvider(Protocol):
    name: str

    async def suggest(self, q: str, limit: int = 5) -> list[Suggestion]:
        """Place suggestions for `q`, limited to the US and Canada."""
        ...

    async def reverse(self, lat: float, lon: float) -> Suggestion | None:
        """The nearest drivable street to the point, at the street's own coordinates.

        None when no street is near enough (`REVERSE_RADIUS_KM`) or it is outside the US and
        Canada; that is an answer, not a failure, so the caller does not fail over.
        """
        ...


# How far from a point picked on the map a street may be. 5 km reaches the section roads of
# the rural Plains; 10 km already snaps the empty Nevada basin to a forest road.
REVERSE_RADIUS_KM = 5
