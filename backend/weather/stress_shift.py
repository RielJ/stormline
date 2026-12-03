"""Moves the Stress scenario's recorded storm onto a Trip (pure).

The storm is a recording of real forecasts at fixed past hours. A Trip plan reads the
forecast at each Checkpoint's ETA, so the storm must be moved to the Trip's dates. The
whole recording is moved by one offset: the recorded instant `anchor_utc` lands on the
Trip's Departure time.

The offset is exact to the second, not rounded to the hour. A Checkpoint's ETA minus the
Departure time depends only on the Route, the Checkpoints and the rest stops, so every ETA
lands on the same recorded instant whatever the Departure time is, and the same Trip under
the Stress scenario grades the same way on any day and at any minute. Shifted series are
no longer on the hour; `weather.forecast_lookup.conditions_at` reads them all the same.
"""

from datetime import datetime

from weather.schemas import HourlySeries


def storm_offset_s(depart_utc: datetime, anchor_utc: datetime) -> int:
    """Seconds to add to every recorded time so that `anchor_utc` lands on `depart_utc`."""
    return round((depart_utc - anchor_utc).total_seconds())


def shift_series(series: HourlySeries, offset_s: int, *, provider: str) -> HourlySeries:
    """The same values, `offset_s` seconds later, labelled with `provider`."""
    return series.model_copy(
        update={"times": [t + offset_s for t in series.times], "provider": provider}
    )
