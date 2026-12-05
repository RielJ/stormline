"""Deterministic Trip text rules: read a Trip description into an `Extraction`, and turn
extracted values into Trip values. Pure: no I/O, no clock (the caller passes `now`).

    extraction = extract("42k lb from Woodridge, IL to Denver tomorrow 6 AM", now=now)
    departure = resolve_departure(extraction, now=now, tz="America/Chicago")

The rules only read what the text says. A value the text does not give stays None, and a
value they cannot read is left out rather than guessed. Place text is returned as written:
coordinates come from the geocoding service, never from here.
"""

import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Literal, get_args
from zoneinfo import ZoneInfo

from trip_plan.schemas import IntervalMi
from trip_plan.validation import MAX_LOAD_LB
from trip_text.schemas import DepartureDay, Extraction, LoadUnit, UnitSystem, WeightUnit

KG_PER_LB = 0.45359237
KM_PER_MI = 1.609344
INTERVALS_MI: tuple[IntervalMi, ...] = get_args(IntervalMi)
# How far a km interval may land from an allowed one: 16, 40 and 80 km are the metric labels.
INTERVAL_TOLERANCE_MI = 0.5

_WEEKDAYS: tuple[DepartureDay, ...] = (
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
)
_MONTHS = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}
_MONTH = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?"
    r"|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
)
_DAY_NAMES = r"(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
_NUM = r"(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)"
_HOURS = r"(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)\b"
_I = re.IGNORECASE

# ---------------------------------------------------------------- places

# Words that end a place name: departure, load, Trip-detail and filler wording. Word forms
# are listed rather than prefixes, so Leavenworth, Pickens or Headland stay whole.
_STOP_WORDS = (
    r"leave|leaves|leaving|depart|departs|departing|departure|start|starts|starting"
    r"|heading|pick\s*-?\s*up|picking|arrive|arriving|tomorrow|today|tonight|now|asap"
    r"|immediately|right\s+(?:now|away)|this\s+\w+|next\s+\w+|" + _DAY_NAMES + r"|by|with"
    r"|carry|carrying|haul|hauls|hauling|load|loads|loaded|weigh|weighs|weighing|weight"
    r"|empty|deadhead|deadheading|sample|samples|sampling|every|interval|checkpoints?"
    r"|spacing|hos|hours|drive|drives|driving|driven|drove|already|fresh|rested|break"
    r"|metric|imperial|units?|using|use|please|thanks?|from|origin|destination|dest"
    r"|deliver|delivering|delivery|drop\s*-?\s*off"
)
# Stops that run into a number, so no word boundary follows them ("at 14:00").
_STOP_PHRASES = (
    r"in\s+(?:\d|an?\b|half\b)|at\s+(?:\d|noon\b|midnight\b|midday\b)|w/"
    r"|on\s+(?:\d|" + _MONTH + r"\b|mon|tue|wed|thu|fri|sat|sun)|" + _MONTH + r"\.?\s+\d"
)
# Where a place name ends: punctuation, a stop word or a number. A full stop after St, Ft
# or Mt is part of the name (St. Louis).
_PLACE_END = re.compile(
    r"[;!?\n()]|(?<!\bst)(?<!\bft)(?<!\bmt)\.(?=\s|$)"
    r"|,?\s*(?:\band\s+|\bthen\s+)?(?:\b(?:" + _STOP_WORDS + r")\b|\b(?:" + _STOP_PHRASES + r"))"
    r"|,?\s*\d",
    _I,
)
_SEPARATOR = re.compile(r"(?:^|\s+)to\s+|\s*(?:->|→|=>)\s*", _I)
_FROM = re.compile(r"\bfrom\s+", _I)
_ORIGIN_LABEL = re.compile(
    r"\b(?:origin|starting\s+(?:at|in|from)|pick\s*-?\s*up\s+(?:at|in|from))\s*:?\s+", _I
)
_DESTINATION_LABEL = re.compile(
    r"\b(?:destination|deliver(?:y|ing)?\s+(?:at|in)|drop\s*-?\s*off\s+(?:at|in)|dest)"
    r"\s*:?\s+",
    _I,
)
# Words that cannot be part of an origin read backwards from "to" ("I need to ...").
_LEAD_WORDS = frozenset(
    """
    haul hauling ship shipping drive driving go going take taking move moving run running
    truck trucking deliver delivering need needs want wants wanna have has had got get
    i we me my our us a an the please plan planning trip route load loads loaded of lb lbs
    pound pounds kg kgs kilo kilos t ton tons tonne tonnes k with carrying up from leaving
    departing tomorrow today tonight now am pm and then on at in by for freight cargo
    goods pallets empty is are be will would like can could
    """.split()  # noqa: SIM905 (a word block reads better than a 100-item list)
)
_MAX_PLACE_WORDS = 6


def _place_ahead(text: str, *, stop_at_separator: bool) -> str | None:
    """The place name at the start of `text`, up to the first word that ends a name."""
    end = len(text)
    if match := _PLACE_END.search(text):
        end = match.start()
    if stop_at_separator and (sep := _SEPARATOR.search(text, 0, end)):
        end = sep.start()
    place = text[:end].strip(" ,:-")
    return place or None


def _place_behind(text: str) -> str | None:
    """The place name that ends `text`, read backwards up to a lead word ("haul ... X")."""
    tokens = list(re.finditer(r"[^\s,]+", text))
    start: int | None = None
    for count, token in enumerate(reversed(tokens)):
        word = token.group().strip(".'\"").lower()
        if count >= _MAX_PLACE_WORDS or word in _LEAD_WORDS or re.search(r"\d", word):
            break
        start = token.start()
    if start is None:
        return None
    return text[start:].strip(" ,:-") or None


def _destination_ahead(text: str) -> str | None:
    """The place after the last "to" in `text` that names one ("to move 9 t to Denver")."""
    found: str | None = None
    for sep in _SEPARATOR.finditer(text):
        found = _place_ahead(text[sep.end() :], stop_at_separator=True) or found
    return found


def _places(text: str) -> tuple[str | None, str | None]:
    origin: str | None = None
    destination: str | None = None
    if match := _FROM.search(text):
        rest = text[match.end() :]
        origin = _place_ahead(rest, stop_at_separator=True)
        if origin and (sep := _SEPARATOR.search(rest, len(origin))):
            destination = _place_ahead(rest[sep.end() :], stop_at_separator=False)
        if destination is None:  # "to Atlanta from Nashville"
            destination = _destination_ahead(text[: match.start()])
    else:
        for sep in _SEPARATOR.finditer(text):
            ahead = _place_ahead(text[sep.end() :], stop_at_separator=False)
            if not ahead:
                continue
            destination = ahead
            origin = _place_behind(text[: sep.start()])
            break
    if origin is None and (match := _ORIGIN_LABEL.search(text)):
        origin = _place_ahead(text[match.end() :], stop_at_separator=True)
    if destination is None and (match := _DESTINATION_LABEL.search(text)):
        destination = _place_ahead(text[match.end() :], stop_at_separator=False)
    return origin, destination


# ---------------------------------------------------------------- load

_LOAD_WITH_UNIT = re.compile(
    r"(?<![\w.,])" + _NUM + r"\s*(k)?\s*"
    r"(lbs?|pounds?|kgs?|kilograms?|kilos?|metric\s+tons?|tonnes?|t|short\s+tons?|tons?)\b",
    _I,
)
_LOAD_BARE = re.compile(
    r"\b(?:load(?:ed)?(?:\s+(?:of|is|weight))?|weigh(?:s|ing|t)?(?:\s+of)?|carrying|hauling"
    r"|haul|gross)\s*:?\s*" + _NUM + r"\s*(k)?\b(?!\s*(?:mi\b|miles?|km\b|h\b|hrs?\b|hours?"
    r"|am\b|pm\b|%|:))",
    _I,
)
# "42k" alone reads as a load: a thousands suffix with no unit names nothing else here.
_LOAD_THOUSANDS = re.compile(
    r"(?<![\w.,])(\d+(?:\.\d+)?)\s?k\b(?!\s*(?:mi\b|miles?|km\b|kilomet|m\b|ft\b|feet))", _I
)
_EMPTY = re.compile(r"\b(?:empty|deadhead(?:ing)?|no\s+load|unloaded)\b", _I)


def _number(raw: str) -> float:
    return float(raw.replace(",", ""))


def _load_unit(raw: str) -> LoadUnit:
    unit = raw.lower()
    if unit.startswith(("lb", "pound")):
        return "lb"
    if unit.startswith(("kg", "kilo")):
        return "kg"
    if unit == "t" or unit.startswith(("tonne", "metric")):
        return "t"
    return "ton"


def _load(text: str) -> tuple[float | None, LoadUnit | None]:
    if match := _LOAD_WITH_UNIT.search(text):
        value = _number(match.group(1)) * (1000 if match.group(2) else 1)
        return value, _load_unit(match.group(3))
    if match := _LOAD_BARE.search(text):
        return _number(match.group(1)) * (1000 if match.group(2) else 1), None
    if match := _LOAD_THOUSANDS.search(text):
        return float(match.group(1)) * 1000, None
    if _EMPTY.search(text):
        return 0.0, None
    return None, None


# ---------------------------------------------------------------- departure

_NOW = re.compile(r"\b(?:right\s+now|right\s+away|now|asap|immediately)\b", _I)
_IN = re.compile(r"\bin\s+(an?|one|half\s+an|\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?|h)\b", _I)
_TIME_AMPM = re.compile(r"\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\b\.?", _I)
_TIME_24H = re.compile(r"\b([01]?\d|2[0-3]):([0-5]\d)\b")
_TIME_AT = re.compile(
    r"\bat\s+(\d{1,2})\b(?!\s*(?:lb|lbs|kg|mi|km|h|hrs?|hours?|t|k|%|,\d|\.\d|:))", _I
)
_TIME_WORD = re.compile(r"\b(noon|midday|midnight)\b", _I)
_DAY = re.compile(r"\b(today|tonight|tomorrow|" + _DAY_NAMES + r")\b", _I)
_DATE_ISO = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_DATE_MONTH_DAY = re.compile(
    r"\b(" + _MONTH + r")\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4})\b)?", _I
)
_DATE_DAY_MONTH = re.compile(
    r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(" + _MONTH + r")\b(?:,?\s+(\d{4})\b)?", _I
)
_DATE_SLASH = re.compile(r"(?<![\d/])(\d{1,2})/(\d{1,2})(?:/(\d{4}|\d{2}))?(?![\d/])")


def _in_minutes(text: str) -> float | None:
    if _NOW.search(text):
        return 0.0
    match = _IN.search(text)
    if not match:
        return None
    amount = match.group(1).lower()
    value = 0.5 if amount.startswith("half") else 1.0 if amount in {"a", "an", "one"} else None
    number = value if value is not None else float(amount)
    per = 1 if match.group(2).lower().startswith("m") else 60
    return number * per


def _time(text: str, *, evening: bool) -> str | None:
    """24-hour HH:MM. A bare hour after "tonight" is read as PM ("tonight at 8")."""
    if match := _TIME_AMPM.search(text):
        hour, minute = int(match.group(1)), int(match.group(2) or 0)
        if not 1 <= hour <= 12 or minute > 59:
            return None
        hour = hour % 12 + (12 if match.group(3).lower() == "p" else 0)
        return f"{hour:02d}:{minute:02d}"
    if match := _TIME_24H.search(text):
        return f"{int(match.group(1)):02d}:{match.group(2)}"
    if match := _TIME_WORD.search(text):
        return "00:00" if match.group(1).lower() == "midnight" else "12:00"
    if match := _TIME_AT.search(text):
        hour = int(match.group(1))
        if hour > 23:
            return None
        if evening and 1 <= hour < 12:
            hour += 12
        return f"{hour:02d}:00"
    return None


def _year(month: int, day: int, year: str | None, now: datetime) -> int:
    """The given year, or the next time that month and day come round (today counts)."""
    if year:
        return int(year) + (2000 if len(year) == 2 else 0)
    today = now.date()
    return today.year + (1 if (month, day) < (today.month, today.day - 1) else 0)


def _date(text: str, now: datetime) -> str | None:
    """YYYY-MM-DD as written. An impossible date (Feb 30) is kept, for the caller to refuse."""
    month: int
    day: int
    year: str | None
    if match := _DATE_ISO.search(text):
        return f"{match.group(1)}-{match.group(2)}-{match.group(3)}"
    if match := _DATE_MONTH_DAY.search(text):
        month, day, year = _MONTHS[match.group(1)[:3].lower()], int(match.group(2)), match.group(3)
    elif match := _DATE_DAY_MONTH.search(text):
        day, month, year = int(match.group(1)), _MONTHS[match.group(2)[:3].lower()], match.group(3)
    elif match := _DATE_SLASH.search(text):
        month, day, year = int(match.group(1)), int(match.group(2)), match.group(3)
    else:
        return None
    return f"{_year(month, day, year, now):04d}-{month:02d}-{day:02d}"


_DAY_WORDS: dict[str, DepartureDay] = {
    "today": "today",
    "tonight": "today",
    "tomorrow": "tomorrow",
    **{day: day for day in _WEEKDAYS},
}


def _day(text: str) -> DepartureDay | None:
    match = _DAY.search(text)
    return _DAY_WORDS[match.group(1).lower()] if match else None


# ---------------------------------------------------------------- Trip details

_INTERVAL = (
    re.compile(
        r"\b(?:every|interval(?:\s+of)?|sampl\w*(?:\s+(?:every|at))?|spacing(?:\s+of)?"
        r"|checkpoints?\s+every)\s*:?\s*(\d+(?:\.\d+)?)\s*(mi|miles?|km|kms|kilomet(?:er|re)s?)\b",
        _I,
    ),
    re.compile(
        r"\b(\d+(?:\.\d+)?)[\s-]*(mi|miles?|km|kilomet(?:er|re)s?)\s+"
        r"(?:interval|sampling|spacing|checkpoints?)\b",
        _I,
    ),
)
_HOS_NAME = r"(?:hos|hours[\s-]of[\s-]service)"
_HOS_OFF = re.compile(
    r"\b(?:no|without|skip|ignore|ignoring|disable|turn\s+off)\s+(?:the\s+)?" + _HOS_NAME + r"\b"
    r"|\b" + _HOS_NAME + r"\s*:?\s*(?:off|disabled|no)\b",
    _I,
)
_HOS_ON = re.compile(
    r"\b(?:with|enable|turn\s+on|apply|follow(?:ing)?)\s+(?:the\s+)?" + _HOS_NAME + r"\b"
    r"|\b" + _HOS_NAME + r"\s*:?\s*(?:on|enabled|yes)\b",
    _I,
)
_DRIVEN = (
    re.compile(
        r"\b(?:already\s+)?(?:driven|drove|been\s+driving|driving\s+for)\s+(?:for\s+)?" + _HOURS,
        _I,
    ),
    re.compile(
        _HOURS + r"\s+(?:already\s+)?(?:driven|into\s+(?:the|my|this)\s+shift"
        r"|on\s+(?:the|my|this)\s+(?:shift|clock)|of\s+driving)",
        _I,
    ),
)
_SINCE_BREAK = (
    re.compile(
        r"(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)?\s+since\s+(?:the\s+|my\s+|a\s+)?(?:last\s+)?break\b",
        _I,
    ),
    re.compile(r"\b(?:last\s+)?break\s+(?:was\s+)?" + _HOURS + r"\s+ago\b", _I),
)
_JUST_BROKE = re.compile(r"\bjust\s+(?:took|had|finished)\s+(?:a\s+|my\s+)?break\b", _I)
_FRESH = re.compile(r"\b(?:fresh|rested)\s+(?:driver|shift|clock)\b|\bfresh\s+driver\b", _I)
_METRIC = re.compile(r"\b(?:in\s+)?metric(?!\s+tons?\b)(?:\s+units)?\b|\bsi\s+units\b", _I)
_US_UNITS = re.compile(r"\b(?:imperial|u\.?s\.?\s+(?:units|customary))\b", _I)


def _first(patterns: tuple[re.Pattern[str], ...], text: str) -> re.Match[str] | None:
    for pattern in patterns:
        if match := pattern.search(text):
            return match
    return None


def _hours(patterns: tuple[re.Pattern[str], ...], text: str) -> float | None:
    match = _first(patterns, text)
    return float(match.group(1)) if match else None


# ---------------------------------------------------------------- extract


def extract(text: str, *, now: datetime) -> Extraction:
    """Read a Trip description. `now` dates "Dec 5" (the next Dec 5) and nothing else."""
    origin, destination = _places(text)
    load_value, load_unit = _load(text)

    in_minutes = _in_minutes(text)
    day = date_text = time_text = None
    if in_minutes is None:
        day = _day(text)
        date_text = _date(text, now)
        time_text = _time(text, evening=bool(re.search(r"\btonight\b", text, _I)))

    interval = _first(_INTERVAL, text)
    hos: Literal["on", "off"] | None = (
        "off" if _HOS_OFF.search(text) else "on" if _HOS_ON.search(text) else None
    )
    driven = _hours(_DRIVEN, text)
    since_break = _hours(_SINCE_BREAK, text)
    if since_break is None and _JUST_BROKE.search(text):
        since_break = 0.0
    if _FRESH.search(text):
        driven = 0.0 if driven is None else driven
        since_break = 0.0 if since_break is None else since_break

    units: UnitSystem | None = (
        "metric" if _METRIC.search(text) else "us" if _US_UNITS.search(text) else None
    )
    return Extraction(
        origin=origin,
        destination=destination,
        load_value=load_value,
        load_unit=load_unit,
        departure_in_minutes=in_minutes,
        departure_day=day,
        departure_date=date_text,
        departure_time=time_text,
        interval_value=float(interval.group(1)) if interval else None,
        interval_unit=(
            None if not interval else "km" if interval.group(2).lower().startswith("k") else "mi"
        ),
        hos=hos,
        hos_driven_h=driven,
        hos_since_break_h=since_break,
        units=units,
    )


# ---------------------------------------------------------------- Trip values


def departure_mentioned(ex: Extraction) -> bool:
    return any(
        value is not None
        for value in (
            ex.departure_in_minutes,
            ex.departure_day,
            ex.departure_date,
            ex.departure_time,
        )
    )


@dataclass(frozen=True)
class Departure:
    """`local` is the origin-local wall clock, YYYY-MM-DDTHH:mm. Both None: not given, or it
    needs the origin's time zone and none was passed."""

    local: str | None = None
    error: str | None = None


NO_TIME_OF_DAY = "Add a departure time of day, for example 6 AM."
NOT_A_DATE = "The departure date is not a calendar date."
NOT_A_TIME = "The departure time is not a time of day."


def _wall_clock(value: datetime) -> str:
    return value.strftime("%Y-%m-%dT%H:%M")


def resolve_departure(ex: Extraction, *, now: datetime, tz: str | None) -> Departure:
    """The Departure time as an origin-local wall clock.

    "in 2 hours", "tomorrow" and a bare time depend on the origin's time zone `tz`; without
    it they stay unresolved (no error). A calendar date with a time needs no zone. A bare
    time is its next occurrence: "at 6 AM" said at 9 AM is tomorrow's.
    """
    zone = ZoneInfo(tz) if tz else None
    if ex.departure_in_minutes is not None:
        if zone is None:
            return Departure()
        at = (now + timedelta(minutes=ex.departure_in_minutes)).astimezone(zone)
        return Departure(local=_wall_clock(at))
    if not departure_mentioned(ex):
        return Departure()
    if ex.departure_time is None:
        return Departure(error=NO_TIME_OF_DAY)
    try:
        hour, minute = (int(part) for part in ex.departure_time.split(":"))
        clock = time(hour, minute)
    except ValueError:
        return Departure(error=NOT_A_TIME)

    if ex.departure_date is not None:
        try:
            day = date.fromisoformat(ex.departure_date)
        except ValueError:
            return Departure(error=NOT_A_DATE)
        return Departure(local=_wall_clock(datetime.combine(day, clock)))
    if zone is None:
        return Departure()

    local_now = now.astimezone(zone).replace(tzinfo=None)
    today = local_now.date()
    if ex.departure_day is None:
        at = datetime.combine(today, clock)
        if at < local_now.replace(second=0, microsecond=0):
            at += timedelta(days=1)
        return Departure(local=_wall_clock(at))
    if ex.departure_day == "today":
        offset = 0
    elif ex.departure_day == "tomorrow":
        offset = 1
    else:
        offset = (_WEEKDAYS.index(ex.departure_day) - today.weekday()) % 7
    return Departure(local=_wall_clock(datetime.combine(today + timedelta(days=offset), clock)))


def load_to_lb(value: float, unit: LoadUnit) -> float:
    """Whole pounds. 20,412 kg (45,000 lb shown in kg) is exactly 45,000 lb, as in the form."""
    if unit == "lb":
        return float(round(value))
    if unit == "ton":
        return float(round(value * 2000))
    kg = value * 1000 if unit == "t" else value
    if round(kg) == round(MAX_LOAD_LB * KG_PER_LB):
        return float(MAX_LOAD_LB)
    return float(round(kg / KG_PER_LB))


def load_display(value: float, unit: LoadUnit) -> tuple[float, WeightUnit]:
    """The load in a unit the app shows: tonnes as kg, short tons as lb."""
    if unit == "t":
        return value * 1000, "kg"
    if unit == "ton":
        return value * 2000, "lb"
    return value, unit


def interval_to_mi(value: float, unit: Literal["mi", "km"]) -> IntervalMi | None:
    """The Sampling interval it names (10, 25 or 50 mi), or None for any other spacing."""
    mi = value / KM_PER_MI if unit == "km" else value
    for allowed in INTERVALS_MI:
        if abs(mi - allowed) <= INTERVAL_TOLERANCE_MI:
            return allowed
    return None


def interval_message(units: UnitSystem) -> str:
    if units == "metric":
        labels = [f"{round(mi * KM_PER_MI)}" for mi in INTERVALS_MI]
        return f"Sampling interval must be {labels[0]}, {labels[1]} or {labels[2]} km."
    first, second, third = INTERVALS_MI
    return f"Sampling interval must be {first}, {second} or {third} mi."
