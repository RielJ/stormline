"""Hours of Service Rest stops (ADR-0007).

The driver is rested at departure. A 30-minute Break follows 8 hours of driving and a 10-hour
Off-duty period follows 11 hours of driving; after the Off-duty period both counts start again.
So within each 11-hour shift of driving there is one Break (at 8 h) and the shift ends with an
Off-duty period. There is no 14-hour window and no 70-hour limit.

A Rest stop is placed at the Route distance where the driving time reaches its threshold. That
distance inverts `checkpoints.drive_time.drive_time_at` (linear between profile points), so the
ETA of a Checkpoint at the Rest stop's distance is exactly the Rest stop's start. A Rest stop is
only taken when driving remains after it: none is placed at or after the destination.
"""

from bisect import bisect_left
from datetime import datetime, timedelta

from checkpoints.drive_time import drive_time_at
from checkpoints.sampling import position_at
from rest_stops.schemas import RestKind, RestStop
from routing.schemas import ProfilePoint, Route

BREAK_AFTER_S = 8 * 3600.0
OFF_DUTY_AFTER_S = 11 * 3600.0
BREAK_S = 30 * 60.0
OFF_DUTY_S = 10 * 3600.0

_DURATION_S: dict[RestKind, float] = {"break": BREAK_S, "off_duty": OFF_DUTY_S}


def plan_rest_stops(route: Route, depart_utc: datetime, hos: bool) -> list[RestStop]:
    """Every Rest stop along `route`, in order. None when Hours of Service is off."""
    if not hos:
        return []
    profile = _profile(route)
    total_drive_s = drive_time_at(profile, route.distance_mi)

    stops: list[RestStop] = []
    rested_s = 0.0
    for drive_s, kind in _schedule(total_drive_s):
        distance_mi = _distance_at(profile, drive_s)
        start = depart_utc + timedelta(seconds=drive_s + rested_s)
        duration_s = _DURATION_S[kind]
        stops.append(
            RestStop(
                distance_mi=distance_mi,
                position=position_at(route.polyline, route.distance_mi, distance_mi),
                start_utc=start,
                end_utc=start + timedelta(seconds=duration_s),
                kind=kind,
            )
        )
        rested_s += duration_s
    return stops


def rest_offset_before(rest_stops: list[RestStop], distance_mi: float) -> float:
    """Seconds of rest taken before the truck reaches `distance_mi`.

    A Rest stop at exactly `distance_mi` is not counted: the ETA there is the arrival, which is
    the Rest stop's start.
    """
    return sum(stop.duration_s for stop in rest_stops if stop.distance_mi < distance_mi)


def _schedule(total_drive_s: float) -> list[tuple[float, RestKind]]:
    """(cumulative driving seconds, kind) of each Rest stop taken before the destination."""
    out: list[tuple[float, RestKind]] = []
    shift_start_s = 0.0
    while True:
        break_s = shift_start_s + BREAK_AFTER_S
        if break_s >= total_drive_s:
            return out
        out.append((break_s, "break"))
        off_duty_s = shift_start_s + OFF_DUTY_AFTER_S
        if off_duty_s >= total_drive_s:
            return out
        out.append((off_duty_s, "off_duty"))
        shift_start_s = off_duty_s


def _profile(route: Route) -> list[ProfilePoint]:
    """The Route's time profile, or a straight line over its totals when it has none."""
    if route.profile:
        return route.profile
    return [
        ProfilePoint(distance_mi=0.0, drive_time_s=0.0),
        ProfilePoint(distance_mi=route.distance_mi, drive_time_s=route.drive_time_s),
    ]


def _distance_at(profile: list[ProfilePoint], drive_s: float) -> float:
    """The smallest Route distance whose `drive_time_at` reaches `drive_s` (its inverse)."""
    times = [p.drive_time_s for p in profile]
    # times[i - 1] < drive_s <= times[i]
    i = bisect_left(times, drive_s)
    if i == 0:
        first = profile[0]
        if first.distance_mi <= 0 or first.drive_time_s <= 0:
            return max(first.distance_mi, 0.0)
        # drive_time_at runs from (0, 0) to the first point when the profile does not start there.
        return first.distance_mi * drive_s / first.drive_time_s
    if i == len(profile):
        return profile[-1].distance_mi
    before, after = profile[i - 1], profile[i]
    share = (drive_s - before.drive_time_s) / (after.drive_time_s - before.drive_time_s)
    return before.distance_mi + share * (after.distance_mi - before.distance_mi)
