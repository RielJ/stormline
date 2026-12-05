"""The deterministic rules: the documented examples, and values they must not invent."""

import json
from datetime import datetime
from pathlib import Path

import pytest

from trip_text import rules
from trip_text.schemas import Extraction

FIXTURES = Path(__file__).parent / "fixtures"
EXAMPLES = json.loads((FIXTURES / "examples.json").read_text(encoding="utf-8"))
NOW = datetime.fromisoformat(EXAMPLES["now"])  # Thu 2026-12-03 06:00 America/Chicago


def empty(**values: object) -> Extraction:
    fields = dict.fromkeys(Extraction.model_fields)
    fields.update(values)
    return Extraction.model_validate(fields)


@pytest.mark.parametrize(
    "example", EXAMPLES["examples"], ids=[e["text"][:40] for e in EXAMPLES["examples"]]
)
def test_rules_read_the_documented_examples(example):
    assert rules.extract(example["text"], now=NOW).model_dump() == example["extraction"]


def test_examples_cover_core_advanced_and_missing_values():
    kinds = {e["kind"] for e in EXAMPLES["examples"]}
    assert kinds == {"core", "advanced", "missing"}


def test_text_without_a_trip_leaves_every_value_null():
    assert rules.extract("Plan a trip", now=NOW) == empty()


def test_unmentioned_values_get_no_default():
    ex = rules.extract("from Woodridge to Denver", now=NOW)

    assert ex.load_value is None
    assert ex.load_unit is None
    assert not rules.departure_mentioned(ex)
    assert ex.interval_value is None
    assert ex.hos is None
    assert ex.hos_driven_h is None
    assert ex.hos_since_break_h is None
    assert ex.units is None


def test_a_bare_load_number_has_no_unit():
    ex = rules.extract("Chicago to Dallas, load 12000", now=NOW)
    assert (ex.load_value, ex.load_unit) == (12000.0, None)


def test_place_text_is_returned_as_written():
    ex = rules.extract("Springfield to St. Louis, MO tonight at 8", now=NOW)
    assert (ex.origin, ex.destination) == ("Springfield", "St. Louis, MO")
    assert (ex.departure_day, ex.departure_time) == ("today", "20:00")


def test_the_extraction_schema_is_strict():
    schema = Extraction.model_json_schema()

    assert schema["additionalProperties"] is False
    assert set(schema["required"]) == set(schema["properties"])
    allowed = {"string", "number", "null"}
    for name, prop in schema["properties"].items():
        types = {option.get("type") for option in prop.get("anyOf", [prop])}
        refs = [option["$ref"] for option in prop.get("anyOf", []) if "$ref" in option]
        assert types - {None} <= allowed, name
        for ref in refs:  # enums only
            target = schema["$defs"][ref.rsplit("/", 1)[1]]
            assert "enum" in target, name


# ---------------------------------------------------------------- departure


def test_relative_departures_need_the_origin_time_zone():
    ex = empty(departure_in_minutes=120.0)

    assert rules.resolve_departure(ex, now=NOW, tz=None) == rules.Departure()
    assert rules.resolve_departure(ex, now=NOW, tz="America/Chicago").local == "2026-12-03T08:00"
    assert rules.resolve_departure(ex, now=NOW, tz="America/Denver").local == "2026-12-03T07:00"


def test_tomorrow_is_read_on_the_origin_wall_clock():
    ex = empty(departure_day="tomorrow", departure_time="06:00")
    assert rules.resolve_departure(ex, now=NOW, tz="America/Toronto").local == "2026-12-04T06:00"


def test_a_bare_time_already_past_today_is_tomorrow():
    ex = empty(departure_time="05:00")
    assert rules.resolve_departure(ex, now=NOW, tz="America/Chicago").local == "2026-12-04T05:00"


def test_a_named_weekday_is_the_next_one():
    ex = empty(departure_day="monday", departure_time="09:00")
    assert rules.resolve_departure(ex, now=NOW, tz="America/Chicago").local == "2026-12-07T09:00"


def test_a_calendar_date_and_time_need_no_time_zone():
    ex = empty(departure_date="2026-12-05", departure_time="14:00")
    assert rules.resolve_departure(ex, now=NOW, tz=None).local == "2026-12-05T14:00"


def test_a_day_without_a_time_is_an_error_not_a_default():
    ex = empty(departure_day="tomorrow")
    assert rules.resolve_departure(ex, now=NOW, tz="America/Chicago") == rules.Departure(
        error=rules.NO_TIME_OF_DAY
    )


@pytest.mark.parametrize(
    ("values", "error"),
    [
        ({"departure_time": "25:00"}, rules.NOT_A_TIME),
        ({"departure_time": "6pm"}, rules.NOT_A_TIME),
        ({"departure_date": "2026-02-30", "departure_time": "06:00"}, rules.NOT_A_DATE),
    ],
)
def test_out_of_schema_departure_values_are_errors(values, error):
    assert rules.resolve_departure(empty(**values), now=NOW, tz="America/Chicago").error == error


# ---------------------------------------------------------------- units


@pytest.mark.parametrize(
    ("value", "unit", "lb"),
    [
        (42000, "lb", 42000),
        (9000, "kg", 19842),
        (20412, "kg", 45000),
        (18, "t", 39683),
        (20, "ton", 40000),
    ],
)
def test_loads_convert_to_whole_pounds(value, unit, lb):
    assert rules.load_to_lb(value, unit) == lb


@pytest.mark.parametrize(
    ("value", "unit", "shown"),
    [(42000, "lb", (42000, "lb")), (9000, "kg", (9000, "kg")), (18, "t", (18000, "kg"))],
)
def test_loads_keep_their_display_unit(value, unit, shown):
    assert rules.load_display(value, unit) == shown


@pytest.mark.parametrize(
    ("value", "unit", "mi"),
    [(10, "mi", 10), (25, "mi", 25), (40, "km", 25), (80, "km", 50), (30, "mi", None)],
)
def test_sampling_intervals_map_to_the_allowed_spacings(value, unit, mi):
    assert rules.interval_to_mi(value, unit) == mi
