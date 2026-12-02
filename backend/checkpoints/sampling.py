"""Checkpoint placement along a Route.

Checkpoints sit at the origin, every Sampling interval along the Route and at the destination.
Each Checkpoint segment runs halfway back to the previous Checkpoint and halfway on to the
next, so the Owned miles of the Checkpoints add up to the Route's length. The two end
Checkpoints own half a segment each, and the last segment may be shorter than the interval.

Distances are Route distances (the routing provider's `distance_mi`). The polyline's own
great-circle length differs slightly from it, so a position at Route distance `d` is the point
at the same share `d / distance_mi` of the polyline's length.
"""

import itertools
from bisect import bisect_right
from math import asin, cos, radians, sin, sqrt

from checkpoints.schemas import CheckpointPlacement
from routing.schemas import LonLat

EARTH_RADIUS_MI = 3958.7613

# A Sampling point closer than this to the destination is the destination.
_SAME_POINT_MI = 1e-6


def place_checkpoints(
    polyline: list[LonLat], distance_mi: float, interval_mi: int
) -> list[CheckpointPlacement]:
    if interval_mi <= 0:
        raise ValueError(f"interval_mi must be positive, got {interval_mi}")
    if not polyline:
        raise ValueError("polyline is empty")

    distances = _checkpoint_distances(max(distance_mi, 0.0), interval_mi)
    positions = _positions_at(
        polyline, [d / distance_mi if distance_mi > 0 else 0.0 for d in distances]
    )
    return [
        CheckpointPlacement(position=position, distance_mi=d, owned_mi=owned)
        for d, position, owned in zip(distances, positions, _owned_miles(distances), strict=True)
    ]


def position_at(polyline: list[LonLat], route_distance_mi: float, distance_mi: float) -> LonLat:
    """The polyline point at Route distance `distance_mi` (same share-of-length rule as above)."""
    if not polyline:
        raise ValueError("polyline is empty")
    share = distance_mi / route_distance_mi if route_distance_mi > 0 else 0.0
    return _positions_at(polyline, [share])[0]


def _checkpoint_distances(distance_mi: float, interval_mi: int) -> list[float]:
    """0, interval, 2 x interval, ... and the destination (always at least 2 Checkpoints)."""
    distances = [0.0]
    step = 1
    while step * interval_mi < distance_mi - _SAME_POINT_MI:
        distances.append(float(step * interval_mi))
        step += 1
    distances.append(distance_mi)
    return distances


def _owned_miles(distances: list[float]) -> list[float]:
    """Halfway back to the previous Checkpoint plus halfway on to the next."""
    last = len(distances) - 1
    return [
        (distances[min(i + 1, last)] - distances[max(i - 1, 0)]) / 2 for i in range(len(distances))
    ]


def _positions_at(polyline: list[LonLat], shares: list[float]) -> list[LonLat]:
    """The polyline point at each share (0..1) of its great-circle length."""
    cumulative = [0.0]
    for a, b in itertools.pairwise(polyline):
        cumulative.append(cumulative[-1] + _haversine_mi(a, b))
    total = cumulative[-1]
    if total <= 0:
        return [polyline[0] for _ in shares]

    out: list[LonLat] = []
    for share in shares:
        if share <= 0:
            out.append(polyline[0])
            continue
        if share >= 1:
            out.append(polyline[-1])
            continue
        target = share * total
        # cumulative[i - 1] <= target < cumulative[i]
        i = bisect_right(cumulative, target)
        start, end = polyline[i - 1], polyline[i]
        span = cumulative[i] - cumulative[i - 1]
        t = (target - cumulative[i - 1]) / span if span > 0 else 0.0
        out.append((start[0] + t * (end[0] - start[0]), start[1] + t * (end[1] - start[1])))
    return out


def _haversine_mi(a: LonLat, b: LonLat) -> float:
    lon1, lat1, lon2, lat2 = map(radians, (a[0], a[1], b[0], b[1]))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_MI * asin(min(1.0, sqrt(h)))
