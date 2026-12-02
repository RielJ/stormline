"""drive_time_at: interpolation by distance between profile points."""

import pytest

from checkpoints.drive_time import drive_time_at
from routing.schemas import ProfilePoint

PROFILE = [
    ProfilePoint(distance_mi=0.0, drive_time_s=0.0),
    ProfilePoint(distance_mi=10.0, drive_time_s=1200.0),
    ProfilePoint(distance_mi=10.0, drive_time_s=1200.0),
    ProfilePoint(distance_mi=30.0, drive_time_s=2400.0),
]


@pytest.mark.parametrize(
    ("distance_mi", "seconds"),
    [
        (-5.0, 0.0),
        (0.0, 0.0),
        (5.0, 600.0),
        (10.0, 1200.0),
        (20.0, 1800.0),
        (30.0, 2400.0),
        (45.0, 2400.0),
    ],
)
def test_interpolates_and_clamps(distance_mi, seconds):
    assert drive_time_at(PROFILE, distance_mi) == pytest.approx(seconds)


def test_empty_profile_is_zero():
    assert drive_time_at([], 10.0) == 0.0
