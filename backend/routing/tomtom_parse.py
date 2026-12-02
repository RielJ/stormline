"""Parse a TomTom Calculate Route response body into Routes.

Polyline: the legs' points joined, as [[lon, lat], ...].
Profile: cumulative (distance, drive time) from `guidance.instructions[]`
(`routeOffsetInMeters`, `travelTimeInSeconds`, both cumulative from the origin). When a
response has no per-instruction times, it falls back to the legs' summaries, so time is
distance-proportional within each leg.
"""

from collections.abc import Mapping, Sequence
from typing import Any

from routing.schemas import LonLat, ProfilePoint, Route

METERS_PER_MILE = 1609.344


class TomTomParseError(ValueError):
    pass


def parse_tomtom_routes(body: Mapping[str, Any], id_prefix: str = "r") -> list[Route]:
    raw_routes = body.get("routes")
    if not isinstance(raw_routes, list):
        raise TomTomParseError("TomTom response has no 'routes' list")
    return [_parse_route(raw, f"{id_prefix}{i}") for i, raw in enumerate(raw_routes)]


def _parse_route(raw: Mapping[str, Any], route_id: str) -> Route:
    summary = raw["summary"]
    length_m = float(summary["lengthInMeters"])
    time_s = float(summary["travelTimeInSeconds"])
    legs: Sequence[Mapping[str, Any]] = raw.get("legs") or []

    polyline = _polyline(legs)
    if len(polyline) < 2:
        raise TomTomParseError(f"route {route_id} has fewer than 2 points")

    profile = _instruction_profile(raw, length_m, time_s) or _leg_profile(legs, length_m, time_s)
    return Route(
        id=route_id,
        polyline=polyline,
        distance_mi=length_m / METERS_PER_MILE,
        drive_time_s=time_s,
        profile=profile,
    )


def _polyline(legs: Sequence[Mapping[str, Any]]) -> list[LonLat]:
    points: list[LonLat] = []
    for leg in legs:
        for p in leg.get("points") or []:
            point = (float(p["longitude"]), float(p["latitude"]))
            if points and points[-1] == point:
                continue
            points.append(point)
    return points


def _instruction_profile(
    raw: Mapping[str, Any], length_m: float, time_s: float
) -> list[ProfilePoint] | None:
    instructions = (raw.get("guidance") or {}).get("instructions") or []
    pairs: list[tuple[float, float]] = []
    for ins in instructions:
        offset = ins.get("routeOffsetInMeters")
        travel = ins.get("travelTimeInSeconds")
        if offset is None or travel is None:
            return None
        pairs.append((float(offset), float(travel)))
    if not pairs:
        return None
    return _monotonic_profile([(0.0, 0.0), *pairs, (length_m, time_s)])


def _leg_profile(
    legs: Sequence[Mapping[str, Any]], length_m: float, time_s: float
) -> list[ProfilePoint]:
    pairs: list[tuple[float, float]] = [(0.0, 0.0)]
    dist = 0.0
    secs = 0.0
    for leg in legs:
        leg_summary = leg.get("summary") or {}
        dist += float(leg_summary.get("lengthInMeters", 0.0))
        secs += float(leg_summary.get("travelTimeInSeconds", 0.0))
        pairs.append((dist, secs))
    pairs.append((length_m, time_s))
    return _monotonic_profile(pairs)


def _monotonic_profile(pairs: list[tuple[float, float]]) -> list[ProfilePoint]:
    """Sort by distance, keep time non-decreasing, drop repeated distances (keep the last)."""
    out: list[ProfilePoint] = []
    max_time = 0.0
    for meters, secs in sorted(pairs, key=lambda p: p[0]):
        max_time = max(max_time, secs)
        point = ProfilePoint(distance_mi=meters / METERS_PER_MILE, drive_time_s=max_time)
        if out and abs(out[-1].distance_mi - point.distance_mi) < 1e-9:
            out[-1] = point
        else:
            out.append(point)
    return out
