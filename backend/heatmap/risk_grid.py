"""Risk level of every Heatmap cell at every Slider hour (pure; ADR-0009).

A cell at Slider hour h is graded exactly like a Checkpoint whose ETA is
departure + h hours: `weather.forecast_lookup.conditions_at` reads the forecast at that
moment, then `risk.rules.grade` applies the Risk rules and the Load rules with the Trip's
Load weight. A Checkpoint and the cell under it therefore agree whenever they share a
forecast series and a moment, including departures that are not on the hour.
"""

from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Final

from risk.rules import grade
from risk.schemas import RISK_SCORE
from weather.forecast_lookup import conditions_at
from weather.schemas import HourlySeries

SLIDER_HOURS: Final = 49
"""Slider hours 0..48 after the Departure time."""
UNKNOWN: Final = -1


def slider_times(depart_utc: datetime) -> list[datetime]:
    """The moment each Slider hour shows: departure + h hours, h = 0..48."""
    return [depart_utc + timedelta(hours=h) for h in range(SLIDER_HOURS)]


def risk_score(series: HourlySeries | None, at: datetime, load_lb: float) -> int:
    """0 (Low) to 4 (No Travel) at one moment, or -1 (Unknown) without a forecast."""
    values = conditions_at(series, at)
    if values is None:
        return UNKNOWN
    return RISK_SCORE[grade(values, load_lb).risk_level]


def risk_grid(
    series: Sequence[HourlySeries | None], times: Sequence[datetime], load_lb: float
) -> list[list[int]]:
    """risk[hour][cell] for each time in `times` and each cell's series."""
    return [[risk_score(s, t, load_lb) for s in series] for t in times]
