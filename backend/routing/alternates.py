"""Third-Route retry through an offset waypoint (ticket 09, ADR-0001, FR-9).

When the provider returns fewer than three Routes, ask it again for a Route through a
waypoint offset to each side of the trip's midpoint, perpendicular to the trip, by 15% of
the straight-line trip length. A candidate is dropped when more than 90% of its length lies
within `OVERLAP_BUFFER_M` of an accepted Route. If there are still fewer than three, the
caller gets what exists plus a notice saying how many.

Geometry is spherical for the waypoints (great-circle midpoint, bearing and destination
point) and a local equirectangular projection for the overlap test, which only compares
points a few hundred metres apart.
"""

import asyncio
import logging
import math
from collections.abc import Sequence
from itertools import pairwise

from routing.providers.base import RoutingError, RoutingProvider
from routing.schemas import LatLon, LonLat, Route, RouteQuery, ViaSide, Waypoint

logger = logging.getLogger(__name__)

TARGET_ROUTES = 3
OFFSET_FRACTION = 0.15
MAX_OVERLAP = 0.90
# A candidate point counts as shared when an accepted Route passes within this distance.
OVERLAP_BUFFER_M = 150.0
# Both polylines are resampled at this spacing, so each sample stands for the same length.
SAMPLE_STEP_M = 100.0

EARTH_RADIUS_M = 6_371_008.8
# Driver's left first: bearing - 90 degrees, then bearing + 90 degrees.
SIDES: tuple[tuple[ViaSide, float], ...] = (("left", -90.0), ("right", 90.0))


async def ensure_routes(
    provider: RoutingProvider, query: RouteQuery, routes: list[Route]
) -> tuple[list[Route], str | None]:
    """Top `routes` up to three distinct Routes through offset waypoints.

    Returns the accepted Routes (the input first, in order) and a notice when fewer than
    three exist. A via request that fails is logged and skipped: the driver still gets the
    Routes the first request found.
    """
    if not routes or len(routes) >= TARGET_ROUTES:
        return routes, None

    accepted = list(routes)
    waypoints = offset_waypoints(query.origin, query.destination)
    needed = TARGET_ROUTES - len(accepted)
    if needed >= len(waypoints):
        # Every side is needed anyway: ask in parallel.
        results = await asyncio.gather(*(_via_routes(provider, query, w) for w in waypoints))
        for candidates in results:
            _accept_distinct(accepted, candidates)
    else:
        # One more Route is enough: stop asking (and spending quota) once it is found.
        for waypoint in waypoints:
            _accept_distinct(accepted, await _via_routes(provider, query, waypoint))
            if len(accepted) >= TARGET_ROUTES:
                break

    accepted = accepted[:TARGET_ROUTES]
    if len(accepted) < TARGET_ROUTES:
        return accepted, few_routes_notice(len(accepted))
    return accepted, None


def few_routes_notice(count: int) -> str:
    noun = "route" if count == 1 else "routes"
    return f"Only {count} distinct {noun} found"


def offset_waypoints(origin: LatLon, destination: LatLon) -> list[Waypoint]:
    """Waypoints to the driver's left and right of the trip's great-circle midpoint.

    Each lies `OFFSET_FRACTION` of the straight-line trip length away, perpendicular to the
    trip's bearing at the midpoint.
    """
    mid = great_circle_midpoint(origin, destination)
    offset_m = OFFSET_FRACTION * haversine_m(origin, destination)
    heading = initial_bearing_deg(mid, destination)
    out: list[Waypoint] = []
    for side, turn in SIDES:
        p = destination_point(mid, heading + turn, offset_m)
        out.append(Waypoint(lat=p.lat, lon=p.lon, side=side))
    return out


async def _via_routes(provider: RoutingProvider, query: RouteQuery, via: Waypoint) -> list[Route]:
    try:
        return await provider.routes(
            query.origin,
            query.destination,
            query.depart_utc,
            query.gvw_kg,
            via=[via],
            max_alternatives=0,
        )
    except RoutingError as exc:
        logger.info("via route skipped", extra={"side": via.side, "reason": exc.message})
        return []


def _accept_distinct(accepted: list[Route], candidates: Sequence[Route]) -> None:
    for candidate in candidates:
        if len(accepted) >= TARGET_ROUTES:
            return
        if all(overlap_fraction(candidate.polyline, r.polyline) <= MAX_OVERLAP for r in accepted):
            accepted.append(candidate)


# --- Overlap ---------------------------------------------------------------------------


def overlap_fraction(
    candidate: Sequence[LonLat],
    accepted: Sequence[LonLat],
    buffer_m: float = OVERLAP_BUFFER_M,
    step_m: float = SAMPLE_STEP_M,
) -> float:
    """Share of `candidate`'s length that lies within `buffer_m` of `accepted` (0..1).

    Both polylines are resampled every `step_m`; the accepted samples go into a grid of
    `buffer_m` cells, so each candidate sample checks only its 3x3 neighbourhood.
    """
    if len(candidate) < 2 or len(accepted) < 2:
        return 0.0
    lat0 = math.radians(
        (sum(p[1] for p in candidate) + sum(p[1] for p in accepted))
        / (len(candidate) + len(accepted))
    )
    cand = _resample(_project(candidate, lat0), step_m)
    acc = _resample(_project(accepted, lat0), step_m)

    grid: dict[tuple[int, int], list[tuple[float, float]]] = {}
    for x, y in acc:
        grid.setdefault((math.floor(x / buffer_m), math.floor(y / buffer_m)), []).append((x, y))

    limit = buffer_m * buffer_m
    shared = 0
    for x, y in cand:
        cx, cy = math.floor(x / buffer_m), math.floor(y / buffer_m)
        if any(
            (x - ax) ** 2 + (y - ay) ** 2 <= limit
            for dx in (-1, 0, 1)
            for dy in (-1, 0, 1)
            for ax, ay in grid.get((cx + dx, cy + dy), ())
        ):
            shared += 1
    return shared / len(cand)


def _project(polyline: Sequence[LonLat], lat0: float) -> list[tuple[float, float]]:
    """[lon, lat] degrees to local metres (equirectangular around latitude `lat0`)."""
    k = math.cos(lat0)
    return [
        (EARTH_RADIUS_M * math.radians(lon) * k, EARTH_RADIUS_M * math.radians(lat))
        for lon, lat in polyline
    ]


def _resample(points: Sequence[tuple[float, float]], step_m: float) -> list[tuple[float, float]]:
    """Points every `step_m` along the line, from its start, plus its end."""
    out = [points[0]]
    carry = 0.0  # distance walked since the last sample
    for (x0, y0), (x1, y1) in pairwise(points):
        seg = math.hypot(x1 - x0, y1 - y0)
        if seg == 0.0:
            continue
        t = step_m - carry
        while t <= seg:
            out.append((x0 + (x1 - x0) * t / seg, y0 + (y1 - y0) * t / seg))
            t += step_m
        carry = (carry + seg) % step_m
    if out[-1] != points[-1]:
        out.append(points[-1])
    return out


# --- Spherical geometry ----------------------------------------------------------------


def haversine_m(a: LatLon, b: LatLon) -> float:
    lat1, lat2 = math.radians(a.lat), math.radians(b.lat)
    dlat = lat2 - lat1
    dlon = math.radians(b.lon - a.lon)
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


def great_circle_midpoint(a: LatLon, b: LatLon) -> LatLon:
    lat1, lon1 = math.radians(a.lat), math.radians(a.lon)
    lat2 = math.radians(b.lat)
    dlon = math.radians(b.lon - a.lon)
    bx = math.cos(lat2) * math.cos(dlon)
    by = math.cos(lat2) * math.sin(dlon)
    lat = math.atan2(math.sin(lat1) + math.sin(lat2), math.hypot(math.cos(lat1) + bx, by))
    lon = lon1 + math.atan2(by, math.cos(lat1) + bx)
    return LatLon(lat=math.degrees(lat), lon=_wrap_lon(math.degrees(lon)))


def initial_bearing_deg(a: LatLon, b: LatLon) -> float:
    """Bearing from `a` towards `b`, clockwise from north, in [0, 360)."""
    lat1, lat2 = math.radians(a.lat), math.radians(b.lat)
    dlon = math.radians(b.lon - a.lon)
    y = math.sin(dlon) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlon)
    return math.degrees(math.atan2(y, x)) % 360.0


def destination_point(start: LatLon, bearing_deg: float, distance_m: float) -> LatLon:
    lat1, lon1 = math.radians(start.lat), math.radians(start.lon)
    brg = math.radians(bearing_deg)
    d = distance_m / EARTH_RADIUS_M
    lat2 = math.asin(math.sin(lat1) * math.cos(d) + math.cos(lat1) * math.sin(d) * math.cos(brg))
    lon2 = lon1 + math.atan2(
        math.sin(brg) * math.sin(d) * math.cos(lat1), math.cos(d) - math.sin(lat1) * math.sin(lat2)
    )
    return LatLon(lat=math.degrees(lat2), lon=_wrap_lon(math.degrees(lon2)))


def _wrap_lon(lon: float) -> float:
    return (lon + 180.0) % 360.0 - 180.0
