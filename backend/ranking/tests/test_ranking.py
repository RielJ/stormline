"""Ranking table tests (pure; ADR-0006).

Each tier decides only when the tiers before it tie, ties are judged after rounding (0.1 mi,
0.01 Average risk), No Travel miles come first, and the eligibility rule and the
all-No-Travel flag hold.
"""

import pytest

from ranking.ranking import rank_routes
from ranking.schemas import RankingCheckpoint, RankingRoute
from risk.schemas import CheckpointRiskLevel


def cp(level: CheckpointRiskLevel, owned_mi: float) -> RankingCheckpoint:
    return RankingCheckpoint(owned_mi=owned_mi, risk_level=level)


def route(
    route_id: str,
    *,
    low: float = 0.0,
    moderate: float = 0.0,
    high: float = 0.0,
    severe: float = 0.0,
    no_travel: float = 0.0,
    unknown: float = 0.0,
    total_time_s: float = 36_000.0,
) -> RankingRoute:
    """A Route with one Checkpoint per non-zero Risk level."""
    miles: dict[CheckpointRiskLevel, float] = {
        "low": low,
        "moderate": moderate,
        "high": high,
        "severe": severe,
        "no_travel": no_travel,
        "unknown": unknown,
    }
    return RankingRoute(
        id=route_id,
        total_time_s=total_time_s,
        checkpoints=[cp(level, mi) for level, mi in miles.items() if mi],
    )


# ---------------------------------------------------------------- summaries


def test_level_miles_sum_owned_miles_per_level_rounded_to_a_tenth():
    r = RankingRoute(
        id="r0",
        total_time_s=1.0,
        checkpoints=[
            cp("low", 12.5),
            cp("low", 25.0),
            cp("high", 0.04),
            cp("high", 0.03),
            cp("severe", 10.04),
            cp("unknown", 2.26),
        ],
    )

    miles = rank_routes([r]).summaries["r0"].level_miles

    assert miles.low == 37.5
    assert miles.moderate == 0.0
    assert miles.high == 0.1  # 0.07 summed, then rounded
    assert miles.severe == 10.0
    assert miles.no_travel == 0.0
    assert miles.unknown == 2.3


def test_average_risk_is_owned_miles_weighted_over_known_miles():
    # (0 * 30 + 2 * 10 + 4 * 5) / 45 = 0.888..., Unknown miles left out.
    r = route("r0", low=30, high=10, no_travel=5, unknown=5)

    assert rank_routes([r]).summaries["r0"].avg_risk == 0.89


def test_average_risk_is_none_without_known_miles():
    assert rank_routes([route("r0", unknown=100)]).summaries["r0"].avg_risk is None


@pytest.mark.parametrize(
    ("unknown", "eligible"),
    [(0, True), (20, True), (20.5, False), (50, False)],
)
def test_route_with_more_than_20_percent_unknown_miles_is_not_eligible(unknown, eligible):
    other = route("r1", low=100)
    r = route("r0", low=100 - unknown, unknown=unknown)

    assert rank_routes([r, other]).summaries["r0"].eligible is eligible


def test_every_route_is_eligible_when_every_route_exceeds_20_percent_unknown():
    result = rank_routes([route("r0", low=70, unknown=30), route("r1", low=10, unknown=90)])

    assert all(s.eligible for s in result.summaries.values())
    assert result.recommendation.route_id == "r0"


def test_ineligible_route_ranks_below_eligible_ones_whatever_its_keys():
    clean_but_unknown = route("r0", low=70, unknown=30)
    severe = route("r1", low=50, severe=50)

    result = rank_routes([clean_but_unknown, severe])

    assert result.order == ["r1", "r0"]
    assert result.recommendation.route_id == "r1"
    assert result.recommendation.deciding_tier is None
    assert result.recommendation.why == [
        "Route A: Route B is not eligible, 30% of its miles have no forecast (Unknown)"
    ]


# ---------------------------------------------------------------- tiers in order


@pytest.mark.parametrize(
    ("better", "worse", "tier"),
    [
        # No Travel decides first, even against fewer Severe and High miles.
        (
            dict(severe=500, high=500, low=100),
            dict(no_travel=0.1, low=1099.9),
            "no_travel_mi",
        ),
        # Severe decides when No Travel ties, even against fewer High miles.
        (
            dict(no_travel=10, severe=20, high=500, low=470),
            dict(no_travel=10, severe=30, low=960),
            "severe_mi",
        ),
        # High decides when No Travel and Severe tie, even against a lower Average risk.
        (
            dict(severe=10, high=20, total_time_s=99_000),
            dict(severe=10, high=30, low=960, total_time_s=1),
            "high_mi",
        ),
        # Average risk decides when the miles tie, even against a faster Route.
        (
            dict(high=10, moderate=10, low=80, total_time_s=99_000),
            dict(high=10, moderate=20, low=70, total_time_s=1),
            "avg_risk",
        ),
        # Total time decides last.
        (
            dict(high=10, low=90, total_time_s=36_000),
            dict(high=10, low=90, total_time_s=36_060),
            "total_time",
        ),
    ],
)
def test_each_tier_decides_only_when_the_tiers_before_it_tie(better, worse, tier):
    # The worse Route comes first, so the order cannot be an accident of input order.
    result = rank_routes([route("worse", **worse), route("better", **better)])

    assert result.order == ["better", "worse"]
    assert result.recommendation.route_id == "better"
    assert result.recommendation.deciding_tier == tier


def test_no_travel_miles_rank_a_route_below_one_with_none():
    result = rank_routes(
        [
            route("r0", no_travel=1, low=99),
            route("r1", severe=99, high=1),
            route("r2", no_travel=0.5, low=99.5),
        ]
    )

    assert result.order == ["r1", "r2", "r0"]


# ---------------------------------------------------------------- ties after rounding


def test_miles_that_round_to_the_same_tenth_tie_and_the_next_tier_decides():
    # 12.34 and 12.31 Severe miles both round to 12.3; High miles decide.
    result = rank_routes(
        [
            route("r0", severe=12.31, high=5, low=82.69),
            route("r1", severe=12.34, high=4, low=83.66),
        ]
    )

    assert result.summaries["r0"].level_miles.severe == result.summaries["r1"].level_miles.severe
    assert result.order == ["r1", "r0"]
    assert result.recommendation.deciding_tier == "high_mi"


def test_average_risk_that_rounds_to_the_same_hundredth_ties_and_time_decides():
    # Average risk 0.999 rounds to 1.00, so it ties 1.00; the faster Route wins.
    result = rank_routes(
        [
            route("r0", moderate=1000, total_time_s=36_000),
            route("r1", moderate=999, low=1, total_time_s=35_000),
        ]
    )

    assert result.summaries["r0"].avg_risk == result.summaries["r1"].avg_risk == 1.0
    assert result.order == ["r1", "r0"]
    assert result.recommendation.deciding_tier == "total_time"


def test_routes_that_tie_on_every_key_keep_their_input_order():
    result = rank_routes([route("r0", low=100), route("r1", low=100)])

    assert result.order == ["r0", "r1"]
    assert result.recommendation.deciding_tier is None
    assert result.recommendation.why == ["Route A: ties Route B on every ranking key"]


# ---------------------------------------------------------------- recommendation


def test_why_names_the_deciding_tier_against_each_other_route_by_label():
    result = rank_routes(
        [
            route("r0", severe=12.4, low=87.6),
            route("r1", low=100),
            route("r2", no_travel=3, low=97),
        ]
    )

    assert result.order == ["r1", "r0", "r2"]
    assert result.recommendation.deciding_tier == "severe_mi"
    assert result.recommendation.why == [
        "Route A: 12.4 fewer Severe miles than Route B",
        "Route A: 3.0 fewer No Travel miles than Route C",
    ]


@pytest.mark.parametrize(
    ("better", "worse", "line"),
    [
        (dict(high=12.3, low=87.7), dict(high=20, low=80), "7.7 fewer High miles than Route B"),
        (
            dict(moderate=10, low=90),
            dict(moderate=20, low=80),
            "lower Average risk than Route B (0.10 vs 0.20)",
        ),
        (
            dict(low=100, total_time_s=36_000),
            dict(low=100, total_time_s=36_000 + 3_900),
            "1 h 05 min faster than Route B",
        ),
        (
            dict(low=100, total_time_s=36_000),
            dict(low=100, total_time_s=36_020),
            "under 1 min faster than Route B",
        ),
    ],
)
def test_why_line_for_each_tier(better, worse, line):
    result = rank_routes([route("better", **better), route("worse", **worse)])

    assert result.recommendation.why == [f"Route A: {line}"]


def test_a_single_route_is_recommended_without_a_deciding_tier():
    result = rank_routes([route("r0", severe=10, low=90)])

    assert result.order == ["r0"]
    assert result.recommendation.route_id == "r0"
    assert result.recommendation.deciding_tier is None
    assert result.recommendation.why == ["Route A: the only Route found for this Trip"]


def test_when_every_route_has_no_travel_miles_the_least_bad_is_recommended_and_flagged():
    result = rank_routes(
        [
            route("r0", no_travel=20, low=80),
            route("r1", no_travel=5, severe=50, low=45),
            route("r2", no_travel=30, low=70),
        ]
    )

    assert result.order == ["r1", "r0", "r2"]
    assert result.recommendation.route_id == "r1"
    assert result.recommendation.all_no_travel is True
    assert result.recommendation.deciding_tier == "no_travel_mi"


def test_all_no_travel_is_false_when_any_eligible_route_has_none():
    result = rank_routes([route("r0", no_travel=20, low=80), route("r1", severe=100)])

    assert result.recommendation.all_no_travel is False


def test_all_no_travel_ignores_ineligible_routes():
    # r1 shows no No Travel miles only because most of it has no forecast.
    result = rank_routes([route("r0", no_travel=20, low=80), route("r1", low=10, unknown=90)])

    assert result.recommendation.route_id == "r0"
    assert result.recommendation.all_no_travel is True


def test_summaries_cover_every_route():
    result = rank_routes([route("r0", low=1), route("r1", low=2)])

    assert set(result.summaries) == {"r0", "r1"}


def test_no_routes_is_an_error():
    with pytest.raises(ValueError):
        rank_routes([])
