"""`future_departure`: a past departure moves to the same weekday and local time in the
first week at or after now; a future one is untouched."""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from routing.depart_shift import future_departure

CHICAGO = "America/Chicago"
NOW = datetime(2026, 12, 3, 12, 0, tzinfo=UTC)  # Thursday


def local(moment: datetime, tz_name: str = CHICAGO) -> datetime:
    return moment.astimezone(ZoneInfo(tz_name))


@pytest.mark.parametrize("ahead", [timedelta(0), timedelta(seconds=1), timedelta(days=7)])
def test_a_departure_not_in_the_past_is_unchanged(ahead):
    depart = NOW + ahead
    assert future_departure(depart, NOW, CHICAGO) == depart


@pytest.mark.parametrize("days_back", [0.01, 1, 2, 6, 7, 8, 13, 14, 15, 29, 30])
def test_a_past_departure_moves_to_the_next_same_weekday_and_time_at_or_after_now(days_back):
    depart = NOW - timedelta(days=days_back)
    shifted = future_departure(depart, NOW, CHICAGO)

    assert shifted >= NOW
    assert shifted - NOW < timedelta(days=7)
    assert local(shifted).weekday() == local(depart).weekday()
    assert local(shifted).time() == local(depart).time()


def test_exactly_one_week_ago_moves_to_now():
    depart = NOW - timedelta(days=7)
    assert future_departure(depart, NOW, CHICAGO) == NOW


def test_just_under_a_week_ago_moves_by_one_week():
    depart = NOW - timedelta(days=7) + timedelta(minutes=1)
    assert future_departure(depart, NOW, CHICAGO) == depart + timedelta(days=7)


def test_the_local_hour_survives_a_dst_change():
    # 2026-03-04 08:00 CST (UTC-6) = 14:00Z. Chicago springs forward on 2026-03-08, so 8:00
    # local is 13:00Z in the week of 2026-03-11 and later. A plain +k*7 days in UTC would
    # land on 07:00 or 09:00 local; the shift keeps 08:00.
    depart = datetime(2026, 3, 4, 14, 0, tzinfo=UTC)
    now = datetime(2026, 3, 11, 12, 0, tzinfo=UTC)  # a Wednesday morning, after the change

    shifted = future_departure(depart, now, CHICAGO)

    assert shifted == datetime(2026, 3, 11, 13, 0, tzinfo=UTC)
    assert local(shifted).hour == 8
    assert local(shifted).weekday() == 2


def test_a_shift_across_the_autumn_change_keeps_the_local_hour():
    # 2026-10-28 08:00 CDT (UTC-5) = 13:00Z; Chicago falls back on 2026-11-01.
    depart = datetime(2026, 10, 28, 13, 0, tzinfo=UTC)
    now = datetime(2026, 11, 4, 10, 0, tzinfo=UTC)

    shifted = future_departure(depart, now, CHICAGO)

    assert shifted == datetime(2026, 11, 4, 14, 0, tzinfo=UTC)
    assert local(shifted).hour == 8


def test_the_result_is_never_in_the_past_even_when_the_dst_hour_would_make_it_so():
    # Local 8:00 a week ago is 14:00Z; DST ended in between, so this week's 8:00 is 14:00Z
    # as well, but a plain UTC shift would give 13:00Z < now.
    depart = datetime(2026, 10, 28, 13, 0, tzinfo=UTC)
    now = datetime(2026, 11, 4, 13, 30, tzinfo=UTC)

    shifted = future_departure(depart, now, CHICAGO)

    assert shifted >= now
    assert shifted == datetime(2026, 11, 4, 14, 0, tzinfo=UTC)
