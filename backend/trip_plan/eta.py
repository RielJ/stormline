"""ETA along a Route (ADR-0007).

ETA(d) = departure + drive time to d + every Rest stop taken before d.
"""

from datetime import datetime, timedelta

from checkpoints.drive_time import drive_time_at
from rest_stops.hos import rest_offset_before
from rest_stops.schemas import RestStop
from routing.schemas import ProfilePoint


def eta_at(
    depart_utc: datetime,
    profile: list[ProfilePoint],
    rest_stops: list[RestStop],
    distance_mi: float,
) -> datetime:
    seconds = drive_time_at(profile, distance_mi) + rest_offset_before(rest_stops, distance_mi)
    return depart_utc + timedelta(seconds=seconds)


def total_time_s(drive_time_s: float, rest_stops: list[RestStop]) -> float:
    return drive_time_s + sum(stop.duration_s for stop in rest_stops)
