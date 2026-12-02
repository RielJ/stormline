"""Origin time zone lookup and local-to-UTC conversion."""

from datetime import UTC, datetime
from functools import lru_cache
from zoneinfo import ZoneInfo

from timezonefinder import TimezoneFinder


@lru_cache(maxsize=1)
def _finder() -> TimezoneFinder:
    return TimezoneFinder()


@lru_cache(maxsize=1024)
def timezone_at(lat: float, lon: float) -> str:
    """IANA time zone name at a point; "UTC" when none is found (e.g. open sea)."""
    return _finder().timezone_at(lat=lat, lng=lon) or "UTC"


def local_to_utc(local: datetime, tz_name: str) -> datetime:
    """A naive local time is read in `tz_name`; an aware one keeps its own offset."""
    if local.tzinfo is None:
        local = local.replace(tzinfo=ZoneInfo(tz_name))
    return local.astimezone(UTC)
