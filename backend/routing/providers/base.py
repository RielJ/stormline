"""RoutingProvider interface (ADR-0001)."""

from datetime import datetime
from typing import Protocol

from routing.schemas import LatLon, Route, Waypoint


class RoutingError(Exception):
    """The provider failed or found no truck route. `message` is safe to show the user."""

    def __init__(self, message: str, *, no_route: bool = False) -> None:
        super().__init__(message)
        self.message = message
        self.no_route = no_route


class RoutingProvider(Protocol):
    name: str

    async def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        depart_utc: datetime,
        gvw_kg: float,
        via: list[Waypoint] | None = None,
        max_alternatives: int = 2,
    ) -> list[Route]:
        """Return up to 1 + `max_alternatives` truck Routes, best first.

        `via` routes through the given waypoints in order (ticket 09 uses one offset
        waypoint). Raises RoutingError when the provider fails or no route exists.
        """
        ...
