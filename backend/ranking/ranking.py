"""Ranking of Routes (pure; ADR-0006). Filled by ticket 06 (wave 2).

Stub: Level miles are summed, the input order is kept and the first Route is recommended.
"""

from ranking.schemas import LevelMiles, RankingResult, RankingRoute, Recommendation, RouteSummary


def rank_routes(routes: list[RankingRoute]) -> RankingResult:
    if not routes:
        raise ValueError("rank_routes needs at least one Route")
    summaries: dict[str, RouteSummary] = {}
    for route in routes:
        miles = LevelMiles()
        for cp in route.checkpoints:
            setattr(miles, cp.risk_level, getattr(miles, cp.risk_level) + cp.owned_mi)
        summaries[route.id] = RouteSummary(level_miles=miles)
    return RankingResult(
        order=[r.id for r in routes],
        summaries=summaries,
        recommendation=Recommendation(route_id=routes[0].id),
    )
