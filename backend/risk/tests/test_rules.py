"""Risk rules table tests: every band edge from the spec's Testing Decisions (ADR-0003),
the Load rules (ADR-0005) and the worst-Condition rule (ADR-0004)."""

import pytest

from risk.rules import grade
from weather.schemas import ConditionValues

CALM = {"wind_mph": 0.0, "rain_in": 0.0, "snow_in": 0.0}
LIGHT_LOAD = 0.0


def values(**overrides: float) -> ConditionValues:
    return ConditionValues(**{**CALM, **overrides})


@pytest.mark.parametrize(
    ("wind_mph", "level"),
    [
        (0.0, "low"),
        (24.9, "low"),
        (25.0, "moderate"),
        (34.9, "moderate"),
        (35.0, "high"),
        (44.9, "high"),
        (45.0, "severe"),
        (54.9, "severe"),
        (55.0, "no_travel"),
        (80.0, "no_travel"),
    ],
)
def test_wind_bands_include_their_lower_edge(wind_mph, level):
    g = grade(values(wind_mph=wind_mph), LIGHT_LOAD)

    assert g.levels.wind == level
    assert g.risk_level == level
    assert g.load_rule is None


@pytest.mark.parametrize(
    ("rain_in", "level"),
    [
        (0.0, "low"),
        (0.0999, "low"),
        (0.10, "moderate"),
        (0.2499, "moderate"),
        (0.25, "high"),
        (0.4999, "high"),
        (0.50, "severe"),
        (1.00, "severe"),
        (1.0001, "no_travel"),
    ],
)
def test_rain_bands_with_severe_including_1_00(rain_in, level):
    g = grade(values(rain_in=rain_in), LIGHT_LOAD)

    assert g.levels.rain == level
    assert g.risk_level == level


@pytest.mark.parametrize(
    ("snow_in", "level"),
    [
        (0.0, "low"),
        (0.49, "low"),
        (0.5, "moderate"),
        (0.99, "moderate"),
        (1.0, "high"),
        (1.99, "high"),
        (2.0, "severe"),
        (3.0, "severe"),
        (3.01, "no_travel"),
    ],
)
def test_snow_bands_with_severe_including_3_0(snow_in, level):
    g = grade(values(snow_in=snow_in), LIGHT_LOAD)

    assert g.levels.snow == level
    assert g.risk_level == level


@pytest.mark.parametrize(
    ("wind_mph", "load_lb", "wind_level", "load_rule"),
    [
        # Wind in [45, 55) with load over 30,000 lb -> No Travel.
        (45.0, 30_000, "severe", None),
        (45.0, 30_001, "no_travel", "wind_45_over_30000_lb"),
        (54.9, 30_001, "no_travel", "wind_45_over_30000_lb"),
        (44.9, 30_001, "high", None),
        # Wind in [35, 45) with load over 40,000 lb -> Severe.
        (35.0, 40_000, "high", None),
        (35.0, 40_001, "severe", "wind_35_over_40000_lb"),
        (44.9, 45_000, "severe", "wind_35_over_40000_lb"),
        (34.9, 45_000, "moderate", None),
        # 35-45 mph at 30,001-40,000 lb: only the 45 mph rule's weight is exceeded.
        (40.0, 35_000, "high", None),
        # No Travel needs no Load rule; 0 lb at 55 mph is still No Travel.
        (55.0, 0, "no_travel", None),
        (55.0, 45_000, "no_travel", None),
        # Below 35 mph no Load rule applies, however heavy the load.
        (24.9, 45_000, "low", None),
        (25.0, 45_000, "moderate", None),
    ],
)
def test_load_rules_raise_only_wind_by_load_weight(wind_mph, load_lb, wind_level, load_rule):
    g = grade(values(wind_mph=wind_mph), load_lb)

    assert g.levels.wind == wind_level
    assert g.load_rule == load_rule
    assert g.levels.rain == "low"
    assert g.levels.snow == "low"


@pytest.mark.parametrize("load_lb", [0, 30_001, 40_001, 45_000])
@pytest.mark.parametrize("wind_mph", [0.0, 24.9, 25.0, 35.0, 44.9, 45.0, 54.9, 55.0, 70.0])
def test_a_load_rule_never_lowers_a_level(wind_mph, load_lb):
    unloaded = grade(values(wind_mph=wind_mph), 0)
    loaded = grade(values(wind_mph=wind_mph), load_lb)

    order = ["low", "moderate", "high", "severe", "no_travel"]
    assert order.index(loaded.levels.wind) >= order.index(unloaded.levels.wind)


def test_load_rules_never_touch_rain_or_snow():
    g = grade(values(rain_in=0.3, snow_in=1.5), 45_000)

    assert g.levels.rain == "high"
    assert g.levels.snow == "high"
    assert g.load_rule is None


def test_gust_never_grades():
    g = grade(values(gust_mph=90.0), 45_000)

    assert g.risk_level == "low"


@pytest.mark.parametrize(
    ("overrides", "load_lb", "risk_level", "deciding"),
    [
        ({"wind_mph": 30.0, "rain_in": 0.3, "snow_in": 2.5}, 0, "severe", "snow"),
        ({"wind_mph": 46.0, "rain_in": 0.6, "snow_in": 0.0}, 0, "severe", "wind"),
        ({"wind_mph": 10.0, "rain_in": 1.2, "snow_in": 2.0}, 0, "no_travel", "rain"),
        # The Load rule makes Wind the worst Condition.
        ({"wind_mph": 45.0, "rain_in": 0.6, "snow_in": 2.0}, 30_001, "no_travel", "wind"),
        # Three High Conditions stay High: no combination bump.
        ({"wind_mph": 35.0, "rain_in": 0.25, "snow_in": 1.0}, 0, "high", "wind"),
        # Ties go to Wind, then Rain, then Snow.
        ({"wind_mph": 0.0, "rain_in": 0.3, "snow_in": 1.0}, 0, "high", "rain"),
        (CALM, 0, "low", "wind"),
    ],
)
def test_worst_condition_wins_and_is_the_deciding_condition(
    overrides, load_lb, risk_level, deciding
):
    g = grade(values(**overrides), load_lb)

    assert g.risk_level == risk_level
    assert g.deciding_condition == deciding
