"""Forecast-hour lookup (ADR-0004): an ETA in [H, H+1) reads rain, showers, snowfall and
gust stamped H+1 and interpolates sustained wind between H and H+1."""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from weather.forecast_lookup import conditions_at
from weather.schemas import HourlySeries

CHICAGO = ZoneInfo("America/Chicago")


def unix(dt: datetime) -> int:
    return int(dt.timestamp())


def series_from(start_utc: datetime, hours: int) -> HourlySeries:
    """Hour i carries distinct values: wind 10 + 2i, gust 100 + i, rain i/100, showers
    i/1000, snowfall i/10. So each reading names the hour it came from."""
    times = [unix(start_utc + timedelta(hours=i)) for i in range(hours)]
    return HourlySeries(
        times=times,
        wind_mph=[10.0 + 2 * i for i in range(hours)],
        gust_mph=[100.0 + i for i in range(hours)],
        rain_in=[i / 100 for i in range(hours)],
        showers_in=[i / 1000 for i in range(hours)],
        snowfall_in=[i / 10 for i in range(hours)],
        provider="fixture",
    )


def index_of(series: HourlySeries, stamp: datetime) -> int:
    return series.times.index(unix(stamp))


START = datetime(2026, 12, 3, 0, 0, tzinfo=UTC)


def test_eta_at_14_20_reads_totals_stamped_15_00_and_interpolates_wind():
    series = series_from(START, 48)
    eta = datetime(2026, 12, 3, 14, 20, tzinfo=CHICAGO)
    h = index_of(series, datetime(2026, 12, 3, 14, 0, tzinfo=CHICAGO))
    end = index_of(series, datetime(2026, 12, 3, 15, 0, tzinfo=CHICAGO))
    assert end == h + 1

    values = conditions_at(series, eta)

    assert values is not None
    assert values.rain_in == pytest.approx(end / 100 + end / 1000)
    assert values.snow_in == pytest.approx(end / 10)
    assert values.gust_mph == pytest.approx(100.0 + end)
    # Wind goes from 10 + 2h to 10 + 2(h+1); a third of the way at :20.
    assert values.wind_mph == pytest.approx(10.0 + 2 * h + 2 / 3)


def test_eta_exactly_on_the_hour_reads_the_next_stamp_and_that_hours_wind():
    series = series_from(START, 48)
    eta = START + timedelta(hours=5)

    values = conditions_at(series, eta)

    assert values is not None
    assert values.snow_in == pytest.approx(6 / 10)
    assert values.wind_mph == pytest.approx(10.0 + 2 * 5)


def test_eta_just_before_the_next_hour_still_reads_that_stamp():
    series = series_from(START, 48)
    eta = START + timedelta(hours=5, minutes=59, seconds=59)

    values = conditions_at(series, eta)

    assert values is not None
    assert values.snow_in == pytest.approx(6 / 10)
    assert values.wind_mph == pytest.approx(10.0 + 2 * 6, abs=0.01)


def test_daylight_saving_change_during_the_trip():
    # Depart Sat Oct 31 2026, 21:00 CDT. Clocks fall back at 02:00 CDT on Nov 1, so
    # 18 h 20 min of driving arrives at 14:20 CST, not 15:20.
    depart = datetime(2026, 10, 31, 21, 0, tzinfo=CHICAGO)
    eta = (depart.astimezone(UTC) + timedelta(hours=18, minutes=20)).astimezone(CHICAGO)
    assert (eta.hour, eta.minute, eta.tzname()) == (14, 20, "CST")
    series = series_from(datetime(2026, 10, 31, 12, 0, tzinfo=UTC), 72)
    h = index_of(series, datetime(2026, 11, 1, 14, 0, tzinfo=CHICAGO))
    end = index_of(series, datetime(2026, 11, 1, 15, 0, tzinfo=CHICAGO))
    assert end == h + 1

    values = conditions_at(series, eta)

    assert values is not None
    assert values.snow_in == pytest.approx(end / 10)
    assert values.gust_mph == pytest.approx(100.0 + end)
    assert values.wind_mph == pytest.approx(10.0 + 2 * h + 2 / 3)


@pytest.mark.parametrize("fold", [0, 1])
def test_the_repeated_hour_at_fall_back_reads_the_right_stamp(fold):
    # 01:20 happens twice on Nov 1 2026 in Chicago: first CDT (fold 0), then CST (fold 1).
    # Each reads the stamp one real hour later, never the other 01:20's hour.
    eta = datetime(2026, 11, 1, 1, 20, tzinfo=CHICAGO, fold=fold)
    series = series_from(datetime(2026, 10, 31, 12, 0, tzinfo=UTC), 48)
    hour_start = eta.astimezone(UTC).replace(minute=0)
    end = index_of(series, hour_start + timedelta(hours=1))

    values = conditions_at(series, eta)

    assert values is not None
    assert values.snow_in == pytest.approx(end / 10)


def test_spring_forward_gap_is_one_real_hour():
    # Mar 8 2026: 01:59 CST is followed by 03:00 CDT. An ETA at 01:30 CST reads 03:00 CDT.
    eta = datetime(2026, 3, 8, 1, 30, tzinfo=CHICAGO)
    series = series_from(datetime(2026, 3, 7, 12, 0, tzinfo=UTC), 48)
    end = index_of(series, datetime(2026, 3, 8, 3, 0, tzinfo=CHICAGO))

    values = conditions_at(series, eta)

    assert values is not None
    assert values.snow_in == pytest.approx(end / 10)


def test_rain_is_rain_plus_showers():
    series = series_from(START, 4)
    series = series.model_copy(update={"rain_in": [0.0, 0.2, 0.0, 0.0]})
    series = series.model_copy(update={"showers_in": [0.0, 0.15, 0.0, 0.0]})

    values = conditions_at(series, START + timedelta(minutes=30))

    assert values is not None
    assert values.rain_in == pytest.approx(0.35)


@pytest.mark.parametrize(
    "eta",
    [
        START - timedelta(seconds=1),  # before the series
        START + timedelta(hours=3),  # the last stamp: no H+1
        START + timedelta(hours=10),  # past the Forecast horizon
    ],
)
def test_eta_outside_the_series_is_unknown(eta):
    assert conditions_at(series_from(START, 4), eta) is None


def test_no_series_is_unknown():
    assert conditions_at(None, START) is None


@pytest.mark.parametrize("field", ["rain_in", "showers_in", "snowfall_in"])
def test_a_missing_graded_value_is_unknown(field):
    series = series_from(START, 4)
    missing = list(getattr(series, field))
    missing[2] = None
    series = series.model_copy(update={field: missing})

    assert conditions_at(series, START + timedelta(hours=1, minutes=10)) is None


def test_missing_wind_at_either_end_is_unknown_but_exactly_on_h_needs_only_h():
    series = series_from(START, 4)
    series = series.model_copy(update={"wind_mph": [10.0, 12.0, None, 16.0]})

    assert conditions_at(series, START + timedelta(hours=1, minutes=10)) is None
    on_h = conditions_at(series, START + timedelta(hours=1))
    assert on_h is not None and on_h.wind_mph == 12.0


def test_a_missing_gust_is_allowed():
    series = series_from(START, 4)
    series = series.model_copy(update={"gust_mph": [None] * 4})

    values = conditions_at(series, START + timedelta(minutes=10))

    assert values is not None
    assert values.gust_mph is None
