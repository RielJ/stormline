"""Trip validation (spec: Inputs).

- Origin and destination must be in the US or Canada. `Place` carries no country, so the
  check uses the IANA time zone at the coordinates (`trip_plan.timezone.timezone_at`):
  every US and Canadian zone is listed below. Open water resolves to "UTC" and fails.
- Load weight is 0-45,000 lb.
- The Departure time is read in the origin's zone and must fall between 30 days ago and
  7 days ahead. A past time is a Replay: the plan uses the weather that was observed.

Each failure raises `ApiError(400, "invalid_trip", message, field)` with a message that is
safe to show the user.
"""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from core.errors import ApiError
from rest_stops.hos import BREAK_AFTER_S, OFF_DUTY_AFTER_S
from trip_plan.schemas import Place, PlanRequest
from trip_plan.timezone import local_to_utc, timezone_at

MAX_LOAD_LB = 45_000
MAX_DAYS_AHEAD = 7
MAX_DAYS_BEHIND = 30

# IANA zones of the US (50 states and DC) and Canada, from tzdb's zone.tab, plus zones
# older boundary data may still return.
US_ZONES = frozenset(
    {
        "America/New_York", "America/Detroit", "America/Kentucky/Louisville",
        "America/Kentucky/Monticello", "America/Indiana/Indianapolis",
        "America/Indiana/Vincennes", "America/Indiana/Winamac", "America/Indiana/Marengo",
        "America/Indiana/Petersburg", "America/Indiana/Vevay", "America/Chicago",
        "America/Indiana/Tell_City", "America/Indiana/Knox", "America/Menominee",
        "America/North_Dakota/Center", "America/North_Dakota/New_Salem",
        "America/North_Dakota/Beulah", "America/Denver", "America/Boise", "America/Phoenix",
        "America/Los_Angeles", "America/Anchorage", "America/Juneau", "America/Sitka",
        "America/Metlakatla", "America/Yakutat", "America/Nome", "America/Adak",
        "Pacific/Honolulu",
    }
)  # fmt: skip
CA_ZONES = frozenset(
    {
        "America/St_Johns", "America/Halifax", "America/Glace_Bay", "America/Moncton",
        "America/Goose_Bay", "America/Toronto", "America/Iqaluit", "America/Winnipeg",
        "America/Resolute", "America/Rankin_Inlet", "America/Regina",
        "America/Swift_Current", "America/Edmonton", "America/Cambridge_Bay",
        "America/Inuvik", "America/Dawson_Creek", "America/Fort_Nelson",
        "America/Whitehorse", "America/Dawson", "America/Vancouver", "America/Atikokan",
        "America/Blanc-Sablon", "America/Creston",
        # Merged into the zones above in recent tzdb releases.
        "America/Montreal", "America/Nipigon", "America/Thunder_Bay", "America/Rainy_River",
        "America/Pangnirtung", "America/Yellowknife",
    }
)  # fmt: skip
US_CA_ZONES = US_ZONES | CA_ZONES


def in_us_or_canada(lat: float, lon: float) -> bool:
    return timezone_at(lat, lon) in US_CA_ZONES


def _check_place(place: Place, field: str) -> None:
    if not in_us_or_canada(place.lat, place.lon):
        raise ApiError(
            400,
            "invalid_trip",
            f"{place.label} is outside the US and Canada. "
            "Trips must start and end in the US or Canada.",
            field,
        )


def _format_local(dt: datetime, tz_name: str) -> str:
    """ "Thu, Dec 10, 6:00 AM CST": the same style as the form's Departure time hint."""
    local = dt.astimezone(ZoneInfo(tz_name))
    hour = local.hour % 12 or 12
    return f"{local:%a, %b} {local.day}, {hour}:{local:%M %p %Z}"


def validate_trip(req: PlanRequest, now: datetime) -> None:
    _check_place(req.origin, "origin")
    _check_place(req.destination, "destination")

    if not 0 <= req.load_lb <= MAX_LOAD_LB:
        raise ApiError(
            400, "invalid_trip", "Load weight must be between 0 and 45,000 lb.", "load_lb"
        )

    _check_hours_driven(req)

    tz_name = timezone_at(req.origin.lat, req.origin.lon)
    depart_utc = local_to_utc(req.departure_local, tz_name)
    latest = now + timedelta(days=MAX_DAYS_AHEAD)
    earliest = now - timedelta(days=MAX_DAYS_BEHIND)
    if depart_utc < earliest:
        raise ApiError(
            400,
            "invalid_trip",
            "Departure time is more than 30 days ago. Pick a time no earlier than "
            f"{_format_local(earliest, tz_name)} (the origin's local time).",
            "departure_local",
        )
    if depart_utc > latest:
        raise ApiError(
            400,
            "invalid_trip",
            "Departure time is more than 7 days ahead. Pick a time no later than "
            f"{_format_local(latest, tz_name)} (the origin's local time).",
            "departure_local",
        )


def _check_hours_driven(req: PlanRequest) -> None:
    """Hours already driven fit one shift (ADR-0007): 0-11 h, 0-8 h since the Break."""
    if not 0 <= req.hos_driven_h <= OFF_DUTY_AFTER_S / 3600:
        raise ApiError(
            400,
            "invalid_trip",
            "Hours driven this shift must be between 0 and 11 h.",
            "hos_driven_h",
        )
    if not 0 <= req.hos_since_break_h <= BREAK_AFTER_S / 3600:
        raise ApiError(
            400,
            "invalid_trip",
            "Hours since the last Break must be between 0 and 8 h.",
            "hos_since_break_h",
        )
    if req.hos_since_break_h > req.hos_driven_h:
        raise ApiError(
            400,
            "invalid_trip",
            "Hours since the last Break cannot be more than the hours driven this shift.",
            "hos_since_break_h",
        )
