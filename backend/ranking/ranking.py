"""Ranking of Routes (pure, no I/O; ADR-0006).

Each Route gets a summary: Level miles for every Risk level including Unknown (rounded to
0.1 mi), Average risk (Owned-miles-weighted Risk score over known miles, rounded to 0.01)
and eligibility (no more than 20% Unknown miles, unless every Route exceeds it).

Routes are ordered eligible first, then by the Ranking keys compared strictly in order,
each lowest first: No Travel miles, Severe miles, High miles, Average risk, total time.
The rounded values are compared, so a difference that rounds away is a tie and the next
key decides. The Recommended route is the first in that order; the API labels Routes by
position (Route A, B, C), so `why` uses the same letters.
"""

import math
from dataclasses import dataclass

from ranking.schemas import (
    DecidingTier,
    LevelMiles,
    RankingResult,
    RankingRoute,
    Recommendation,
    RouteSummary,
)
from risk.schemas import RISK_SCORE

MAX_UNKNOWN_SHARE = 0.2
"""A Route with more than this share of Unknown miles is not an Eligible route."""

MILES_DIGITS = 1
AVG_RISK_DIGITS = 2

TIERS: tuple[DecidingTier, ...] = ("no_travel_mi", "severe_mi", "high_mi", "avg_risk", "total_time")

_MILES_TIER_LABEL: dict[DecidingTier, str] = {
    "no_travel_mi": "No Travel",
    "severe_mi": "Severe",
    "high_mi": "High",
}


@dataclass(frozen=True)
class _Ranked:
    route: RankingRoute
    summary: RouteSummary
    unknown_share: float

    def key(self, tier: DecidingTier) -> float:
        """The rounded value compared for `tier`; a Route without known miles is worst."""
        miles = self.summary.level_miles
        match tier:
            case "no_travel_mi":
                return miles.no_travel
            case "severe_mi":
                return miles.severe
            case "high_mi":
                return miles.high
            case "avg_risk":
                avg = self.summary.avg_risk
                return math.inf if avg is None else avg
            case "total_time":
                return self.route.total_time_s

    def keys(self) -> tuple[float, ...]:
        return tuple(self.key(tier) for tier in TIERS)


def rank_routes(routes: list[RankingRoute]) -> RankingResult:
    if not routes:
        raise ValueError("rank_routes needs at least one Route")

    ranked = [_summarize(route) for route in routes]
    every_route_exceeds = all(r.unknown_share > MAX_UNKNOWN_SHARE for r in ranked)
    ranked = [
        _Ranked(
            route=r.route,
            summary=r.summary.model_copy(
                update={"eligible": every_route_exceeds or r.unknown_share <= MAX_UNKNOWN_SHARE}
            ),
            unknown_share=r.unknown_share,
        )
        for r in ranked
    ]
    # Stable sort: Routes that tie on every key keep the provider's order.
    order = sorted(ranked, key=lambda r: (not r.summary.eligible, r.keys()))

    best = order[0]
    runner_up = order[1] if len(order) > 1 else None
    deciding_tier = (
        _deciding_tier(best, runner_up)
        if runner_up is not None and runner_up.summary.eligible
        else None
    )
    why = (
        [_why(best, other, label=_label(i)) for i, other in enumerate(order[1:], start=1)]
        if len(order) > 1
        else [f"{_label(0)}: the only Route found for this Trip"]
    )
    return RankingResult(
        order=[r.route.id for r in order],
        summaries={r.route.id: r.summary for r in ranked},
        recommendation=Recommendation(
            route_id=best.route.id,
            deciding_tier=deciding_tier,
            why=why,
            # The best eligible Route has No Travel miles only when every eligible one does.
            all_no_travel=best.summary.level_miles.no_travel > 0,
        ),
    )


def _summarize(route: RankingRoute) -> _Ranked:
    totals = dict.fromkeys(LevelMiles.model_fields, 0.0)
    weighted_score = 0.0
    for cp in route.checkpoints:
        totals[cp.risk_level] += cp.owned_mi
        if cp.risk_level != "unknown":
            weighted_score += RISK_SCORE[cp.risk_level] * cp.owned_mi

    route_mi = sum(totals.values())
    known_mi = route_mi - totals["unknown"]
    avg_risk = round(weighted_score / known_mi, AVG_RISK_DIGITS) if known_mi > 0 else None
    level_miles = LevelMiles(
        **{level: round(mi, MILES_DIGITS) for level, mi in totals.items()},
    )
    return _Ranked(
        route=route,
        summary=RouteSummary(level_miles=level_miles, avg_risk=avg_risk),
        unknown_share=totals["unknown"] / route_mi if route_mi > 0 else 0.0,
    )


def _deciding_tier(best: _Ranked, other: _Ranked) -> DecidingTier | None:
    """The first key on which `best` beats `other`; None when they tie on every key."""
    for tier in TIERS:
        if best.key(tier) != other.key(tier):
            return tier
    return None


def _label(index: int) -> str:
    """ "Route A", "Route B", … by position in the order, as the frontend labels cards."""
    return f"Route {chr(ord('A') + index)}"


def _why(best: _Ranked, other: _Ranked, *, label: str) -> str:
    """One line that says why the Recommended route (Route A) ranks above `other`."""
    head = _label(0)
    if best.summary.eligible and not other.summary.eligible:
        return (
            f"{head}: {label} is not eligible, {other.unknown_share:.0%} of its miles "
            "have no forecast (Unknown)"
        )
    tier = _deciding_tier(best, other)
    if tier is None:
        return f"{head}: ties {label} on every ranking key"
    if tier in _MILES_TIER_LABEL:
        diff = other.key(tier) - best.key(tier)
        return f"{head}: {diff:.1f} fewer {_MILES_TIER_LABEL[tier]} miles than {label}"
    if tier == "avg_risk":
        theirs = other.summary.avg_risk
        return (
            f"{head}: lower Average risk than {label} "
            f"({best.key(tier):.2f} vs {'Unknown' if theirs is None else f'{theirs:.2f}'})"
        )
    return f"{head}: {_format_duration(other.key(tier) - best.key(tier))} faster than {label}"


def _format_duration(seconds: float) -> str:
    """ "1 h 05 min", "12 min" or "under 1 min", like the frontend's formatDuration."""
    total_minutes = round(seconds / 60)
    if total_minutes == 0:
        return "under 1 min"
    hours, minutes = divmod(total_minutes, 60)
    if hours == 0:
        return f"{minutes} min"
    return f"{hours} h {minutes:02d} min"
