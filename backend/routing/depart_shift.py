"""Move a past departure into the coming week for the live router (pure).

TomTom's docs do not promise that a past `departAt` is honoured (its SDK says a past time
"defaults to departing now"). We route with `traffic=false`, so the speeds depend only on the
weekday and the local time of day. A past departure (a Replay) is therefore sent as the
first instant at or after `now` that has the same weekday and local wall-clock time:
`depart + k * 7 days`, with k the smallest whole number of weeks that gets there.

The shift is done on the origin's local wall clock, so a DST change between the two dates
does not move the local hour. A Route holds no absolute times (only distances and drive
times from the origin), so there is nothing to shift back: the plan service anchors the
Route at the requested departure.
"""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

WEEK = timedelta(days=7)


def future_departure(depart_utc: datetime, now: datetime, tz_name: str) -> datetime:
    """`depart_utc` itself when it is not before `now`; else the same weekday and local
    time in the first week at or after `now` (UTC). Both datetimes must be aware."""
    if depart_utc >= now:
        return depart_utc
    tz = ZoneInfo(tz_name)
    wall = depart_utc.astimezone(tz).replace(tzinfo=None)
    # Whole weeks in UTC never overshoot `now`; a DST change can leave the wall-clock
    # result up to an hour short, so step on until it is not in the past.
    weeks = (now - depart_utc) // WEEK
    while True:
        shifted = (wall + weeks * WEEK).replace(tzinfo=tz).astimezone(ZoneInfo("UTC"))
        if shifted >= now:
            return shifted
        weeks += 1
