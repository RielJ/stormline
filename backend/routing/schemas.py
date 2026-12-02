"""Routing data shapes shared by the providers, the parser and the Trip plan service."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# A polyline vertex or map position: [lon, lat] (GeoJSON / deck.gl order).
LonLat = tuple[float, float]


class LatLon(BaseModel):
    model_config = ConfigDict(frozen=True)

    lat: float
    lon: float


ViaSide = Literal["left", "right", "near"]


class Waypoint(LatLon):
    """A via point. `side` names which offset it is (ticket 09), so the fixture provider can
    replay a recording keyed by side instead of by coordinates."""

    side: ViaSide | None = None


class ProfilePoint(BaseModel):
    """One point of a Route's distance-to-drive-time profile (cumulative from the origin)."""

    model_config = ConfigDict(frozen=True)

    distance_mi: float
    drive_time_s: float


class Route(BaseModel):
    """One drivable truck path as returned by a RoutingProvider (internal model)."""

    id: str
    polyline: list[LonLat] = Field(description="[[lon, lat], ...] from origin to destination")
    distance_mi: float
    drive_time_s: float
    profile: list[ProfilePoint] = Field(
        description="Distance-to-drive-time profile; first point (0, 0), last (distance, time)."
    )


class RouteQuery(BaseModel):
    """Everything a RoutingProvider needs for one Trip; also passed to `ensure_routes`."""

    model_config = ConfigDict(frozen=True)

    origin: LatLon
    destination: LatLon
    depart_utc: datetime
    gvw_kg: float
