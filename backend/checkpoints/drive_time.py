"""Driving time to a Route distance from its time profile (ADR-0007).

The profile holds cumulative (distance, drive time) pairs at each guidance instruction. Between
two instructions the time is interpolated linearly by distance. Distances before the start or
past the end of the profile are clamped to it.
"""

from bisect import bisect_right

from routing.schemas import ProfilePoint


def drive_time_at(profile: list[ProfilePoint], distance_mi: float) -> float:
    """Seconds of driving from the origin to `distance_mi` along the Route."""
    if not profile:
        return 0.0
    if distance_mi <= profile[0].distance_mi:
        first = profile[0]
        if first.distance_mi <= 0:
            return first.drive_time_s
        # The profile should start at (0, 0); if it does not, run from (0, 0) to its first point.
        return first.drive_time_s * max(distance_mi, 0.0) / first.distance_mi
    if distance_mi >= profile[-1].distance_mi:
        return profile[-1].drive_time_s

    # profile[i - 1].distance_mi <= distance_mi < profile[i].distance_mi
    i = bisect_right([p.distance_mi for p in profile], distance_mi)
    before, after = profile[i - 1], profile[i]
    span = after.distance_mi - before.distance_mi
    if span <= 0:
        return after.drive_time_s
    share = (distance_mi - before.distance_mi) / span
    return before.drive_time_s + share * (after.drive_time_s - before.drive_time_s)
