"""Trip plan service: the deep module behind POST /api/plan (main test seam).

One call turns a Trip into a Trip plan. Steps, in order (each pure module is owned by the
ticket named in docs/seams/wave-1.md):

1. validate        trip_plan.validation.validate_trip
2. route           RoutingProvider.routes
3. more routes     routing.alternates.ensure_routes
4. checkpoints     checkpoints.sampling.place_checkpoints
5. rest stops      rest_stops.hos.plan_rest_stops
6. ETA             trip_plan.eta (drive_time_at + rest_offset_before)
7. weather at ETA  WeatherProvider.hourly (one batched call) + forecast_lookup.conditions_at
8. risk            risk.rules.grade
9. ranking         ranking.ranking.rank_routes
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from checkpoints.sampling import place_checkpoints
from checkpoints.schemas import Checkpoint, CheckpointPlacement
from core import providers
from core.errors import ApiError
from core.http import plan_context
from ranking.ranking import rank_routes
from ranking.schemas import RankingCheckpoint, RankingRoute, RouteSummary
from rest_stops.hos import plan_rest_stops
from rest_stops.schemas import RestStop, RestStopOut
from risk.rules import grade
from routing.alternates import ensure_routes
from routing.providers.base import RoutingError
from routing.schemas import LatLon, Route, RouteQuery
from trip_plan.eta import eta_at, total_time_s
from trip_plan.gvw import gross_vehicle_weight_kg
from trip_plan.plan_id import encode_plan_id
from trip_plan.schemas import PlanRequest, PlanResponse, PlanRoute
from trip_plan.timezone import local_to_utc, timezone_at
from trip_plan.validation import validate_trip
from weather.forecast_lookup import conditions_at
from weather.providers.base import WeatherError
from weather.schemas import HourlySeries


@dataclass
class _RouteWork:
    route: Route
    placements: list[CheckpointPlacement]
    rest_stops: list[RestStop]
    etas: list[datetime]


async def build_trip_plan(req: PlanRequest, now: datetime | None = None) -> PlanResponse:
    now = now or datetime.now(UTC)
    validate_trip(req, now)

    plan_id = encode_plan_id(req)
    with plan_context(plan_id):
        tz_name = timezone_at(req.origin.lat, req.origin.lon)
        depart_utc = local_to_utc(req.departure_local, tz_name)
        query = RouteQuery(
            origin=LatLon(lat=req.origin.lat, lon=req.origin.lon),
            destination=LatLon(lat=req.destination.lat, lon=req.destination.lon),
            depart_utc=depart_utc,
            gvw_kg=gross_vehicle_weight_kg(req.load_lb),
        )
        routes, notice = await _routes(query)

        work = [_place(route, req, depart_utc) for route in routes]
        checkpoints = await _grade_checkpoints(work, req)

        ranking = rank_routes(
            [
                RankingRoute(
                    id=w.route.id,
                    total_time_s=total_time_s(w.route.drive_time_s, w.rest_stops),
                    checkpoints=[
                        RankingCheckpoint(owned_mi=cp.owned_mi, risk_level=cp.risk_level)
                        for cp in cps
                    ],
                )
                for w, cps in zip(work, checkpoints, strict=True)
            ]
        )
        by_id = {
            w.route.id: _plan_route(w, cps, depart_utc, ranking.summaries[w.route.id])
            for w, cps in zip(work, checkpoints, strict=True)
        }
        return PlanResponse(
            plan_id=plan_id,
            timezone=tz_name,
            notice=notice,
            routes=[by_id[route_id] for route_id in ranking.order],
            recommendation=ranking.recommendation,
        )


async def _routes(query: RouteQuery) -> tuple[list[Route], str | None]:
    provider = providers.routing_provider()
    try:
        routes = await provider.routes(
            query.origin, query.destination, query.depart_utc, query.gvw_kg, None, 2
        )
        routes, notice = await ensure_routes(provider, query, routes)
    except RoutingError as exc:
        raise ApiError(502, "no_route" if exc.no_route else "routing_failed", exc.message) from exc
    if not routes:
        raise ApiError(502, "no_route", "No truck route was found for this trip.")
    return routes, notice


def _place(route: Route, req: PlanRequest, depart_utc: datetime) -> _RouteWork:
    placements = place_checkpoints(route.polyline, route.distance_mi, req.interval_mi)
    rest_stops = plan_rest_stops(route, depart_utc, req.hos)
    etas = [eta_at(depart_utc, route.profile, rest_stops, p.distance_mi) for p in placements]
    return _RouteWork(route=route, placements=placements, rest_stops=rest_stops, etas=etas)


async def _grade_checkpoints(work: list[_RouteWork], req: PlanRequest) -> list[list[Checkpoint]]:
    points = [LatLon(lat=p.position[1], lon=p.position[0]) for w in work for p in w.placements]
    all_etas = [eta for w in work for eta in w.etas]
    series: list[HourlySeries | None]
    try:
        series = await providers.weather_provider(req.scenario).hourly(
            points,
            start_utc=min(all_etas) - timedelta(hours=1),
            end_utc=max(all_etas) + timedelta(hours=2),
        )
    except WeatherError:
        series = [None] * len(points)

    out: list[list[Checkpoint]] = []
    i = 0
    for w in work:
        cps: list[Checkpoint] = []
        for placement, eta in zip(w.placements, w.etas, strict=True):
            cps.append(_checkpoint(placement, eta, series[i], req.load_lb))
            i += 1
        out.append(cps)
    return out


def _checkpoint(
    placement: CheckpointPlacement, eta: datetime, series: HourlySeries | None, load_lb: float
) -> Checkpoint:
    base = Checkpoint(
        position=placement.position,
        distance_mi=placement.distance_mi,
        eta_utc=eta,
        owned_mi=placement.owned_mi,
    )
    values = conditions_at(series, eta)
    if values is None:
        return base
    g = grade(values, load_lb)
    return base.model_copy(
        update={
            "wind_mph": values.wind_mph,
            "rain_in": values.rain_in,
            "snow_in": values.snow_in,
            "gust_mph": values.gust_mph,
            "levels": g.levels,
            "risk_level": g.risk_level,
            "deciding_condition": g.deciding_condition,
            "load_rule": g.load_rule,
        }
    )


def _plan_route(
    w: _RouteWork, checkpoints: list[Checkpoint], depart_utc: datetime, summary: RouteSummary
) -> PlanRoute:
    route = w.route
    return PlanRoute(
        id=route.id,
        polyline=route.polyline,
        distance_mi=route.distance_mi,
        drive_time_s=route.drive_time_s,
        total_time_s=total_time_s(route.drive_time_s, w.rest_stops),
        eta_utc=eta_at(depart_utc, route.profile, w.rest_stops, route.distance_mi),
        summary=summary,
        rest_stops=[RestStopOut.from_internal(s) for s in w.rest_stops],
        checkpoints=checkpoints,
        profile=route.profile,
    )
