"""Forecast source metadata for a Trip plan (pure; spec: Heatmap and forecast source).

`forecast_meta` turns what the Trip plan used into `PlanResponse.forecast`:

- `planned_at`: when the plan was built, in UTC. Always set.
- `providers`: display names of the providers whose series supplied at least one
  Checkpoint forecast, in `PROVIDER_ORDER`; an unknown provider name follows, as is.
- `updated_at`: the oldest `updated_at` among those series (NWS: issue time; Open-Meteo
  and fixture: fetch time). `stale_at` is that plus `stale_after_s`.
- `coverage`: the share of Checkpoints, across every Route, whose Risk level is not
  `unknown`; 0 when there are none.

- `replay`: the Departure time had passed at `planned_at`.

With no series used, providers is empty, both times are None and coverage is 0.
"""

from collections.abc import Iterable, Sequence
from datetime import UTC, datetime, timedelta

from checkpoints.schemas import Checkpoint
from trip_plan.schemas import ForecastMeta
from weather.schemas import HourlySeries

PROVIDER_ORDER: dict[str, str] = {
    "nws": "NWS",
    "open-meteo": "Open-Meteo",
    "fixture": "Fixture",
}
"""Provider name (`HourlySeries.provider`) -> display name, in display order."""


def forecast_meta(
    *,
    planned_at: datetime,
    depart_utc: datetime,
    used: Iterable[HourlySeries],
    checkpoints: Sequence[Checkpoint],
    stale_after_s: float,
) -> ForecastMeta:
    """`used` holds the series that supplied at least one Checkpoint forecast (repeats are
    fine); `checkpoints` holds every Checkpoint of every Route."""
    series = list(used)
    names = {s.provider for s in series}
    known = [PROVIDER_ORDER[n] for n in PROVIDER_ORDER if n in names]
    others = sorted(names - PROVIDER_ORDER.keys())

    times = [_utc(s.updated_at) for s in series if s.updated_at is not None]
    updated_at = min(times) if times else None
    stale_at = updated_at + timedelta(seconds=stale_after_s) if updated_at else None

    graded = sum(1 for cp in checkpoints if cp.risk_level != "unknown")
    coverage = graded / len(checkpoints) if checkpoints else 0.0

    return ForecastMeta(
        planned_at=_utc(planned_at),
        providers=[*known, *others],
        updated_at=updated_at,
        stale_at=stale_at,
        coverage=coverage,
        replay=_utc(depart_utc) < _utc(planned_at),
    )


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)
