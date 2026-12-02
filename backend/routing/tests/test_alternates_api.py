"""Third-Route retry (ticket 09), API seam.

POST /api/plan with fakes built on the recorded TomTom responses. The fakes drop
alternatives from the direct response (so TomTom "returns" one or two Routes) and can
answer a via call with another side's recording, e.g. the near-duplicate `via-near`.
"""

import asyncio
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
import time_machine

from core.testing import RECORDED_NOW, plan_request, routing_fixture, use_providers
from routing.alternates import (
    ensure_routes,
    great_circle_midpoint,
    offset_waypoints,
)
from routing.providers.base import RoutingError
from routing.providers.fixture import RECORDED_TRIPS
from routing.schemas import LatLon, Route, RouteQuery, ViaSide, Waypoint
from routing.tests.test_tomtom_provider import VIA_POINTS, Replay, _body, _locations

WOODRIDGE, DENVER = RECORDED_TRIPS["woodridge-denver"]


class FewRoutes:
    """The fixture RoutingProvider, with TomTom returning only `direct` Routes.

    `via` maps the side asked for to the recording that answers it; a side mapped to
    `None` fails with a RoutingError.
    """

    name = "few-routes"

    def __init__(self, direct: int, via: dict[ViaSide, ViaSide | None] | None = None) -> None:
        self.fixture = routing_fixture()
        self.direct = direct
        self.via = via or {}
        self.calls: list[dict[str, Any]] = []

    async def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        depart_utc: datetime,
        gvw_kg: float,
        via: list[Waypoint] | None = None,
        max_alternatives: int = 2,
    ) -> list[Route]:
        self.calls.append({"via": via, "max_alternatives": max_alternatives})
        if not via:
            routes = await self.fixture.routes(
                origin, destination, depart_utc, gvw_kg, None, max_alternatives
            )
            return routes[: self.direct]
        side = via[0].side
        assert side is not None
        answer = self.via.get(side, side)
        if answer is None:
            raise RoutingError("TomTom: No route.", no_route=True)
        recorded = [via[0].model_copy(update={"side": answer})]
        return await self.fixture.routes(
            origin, destination, depart_utc, gvw_kg, recorded, max_alternatives
        )

    @property
    def via_sides(self) -> list[ViaSide | None]:
        return [c["via"][0].side for c in self.calls if c["via"]]


@pytest.fixture
def plan(client):
    def post(provider: FewRoutes) -> dict[str, Any]:
        with use_providers(routing=provider):
            response = client.post("/api/plan", plan_request(), content_type="application/json")
        assert response.status_code == 200, response.content
        body: dict[str, Any] = response.json()
        return body

    with time_machine.travel(RECORDED_NOW, tick=False):
        yield post


def route_ids(body: dict[str, Any]) -> set[str]:
    return {r["id"] for r in body["routes"]}


# --- API seam --------------------------------------------------------------------------


def test_three_routes_need_no_retry(plan):
    provider = FewRoutes(direct=3)
    body = plan(provider)

    assert route_ids(body) == {"r0", "r1", "r2"}
    assert body["notice"] is None
    assert provider.via_sides == []


def test_one_route_is_topped_up_through_both_sides(plan):
    provider = FewRoutes(direct=1)
    body = plan(provider)

    assert route_ids(body) == {"r0", "via-left-0", "via-right-0"}
    assert body["notice"] is None
    assert provider.via_sides == ["left", "right"]
    # Via requests ask for one Route each, through one waypoint.
    assert all(len(c["via"]) == 1 and c["max_alternatives"] == 0 for c in provider.calls[1:])


def test_two_routes_need_one_side_only(plan):
    provider = FewRoutes(direct=2)
    body = plan(provider)

    assert route_ids(body) == {"r0", "r1", "via-left-0"}
    assert body["notice"] is None
    assert provider.via_sides == ["left"]


def test_two_routes_drop_a_near_duplicate_and_try_the_other_side(plan):
    provider = FewRoutes(direct=2, via={"left": "near"})
    body = plan(provider)

    # via-near runs on I-80 with r0 (>90% shared), so the right side is asked next.
    assert route_ids(body) == {"r0", "r1", "via-right-0"}
    assert body["notice"] is None
    assert provider.via_sides == ["left", "right"]


def test_one_route_with_a_near_duplicate_returns_two_and_a_notice(plan):
    body = plan(FewRoutes(direct=1, via={"left": "near"}))

    assert route_ids(body) == {"r0", "via-right-0"}
    assert body["notice"] == "Only 2 distinct routes found"


def test_one_route_and_only_near_duplicates_returns_one_and_a_notice(plan):
    body = plan(FewRoutes(direct=1, via={"left": "near", "right": "near"}))

    assert route_ids(body) == {"r0"}
    assert body["notice"] == "Only 1 distinct route found"
    # The kept Route is a full Trip plan Route.
    [route] = body["routes"]
    assert route["checkpoints"]
    assert body["recommendation"]["route_id"] == "r0"


def test_a_failed_via_request_is_skipped(plan):
    body = plan(FewRoutes(direct=2, via={"left": None}))

    assert route_ids(body) == {"r0", "r1", "via-right-0"}
    assert body["notice"] is None


def test_failed_via_requests_still_return_the_first_routes(plan):
    body = plan(FewRoutes(direct=2, via={"left": None, "right": None}))

    assert route_ids(body) == {"r0", "r1"}
    assert body["notice"] == "Only 2 distinct routes found"


def test_live_provider_sends_one_via_point_and_no_alternatives(client):
    """The live TomTom provider on a replaying transport: one direct Route, then two via
    requests, each answered with the recording that passes on the same side of the trip."""
    mid_lat = great_circle_midpoint(WOODRIDGE, DENVER).lat

    def respond(request: httpx.Request) -> httpx.Response:
        points = _locations(request)
        if len(points) == 2:
            body = _body("woodridge-denver")
            return httpx.Response(200, json={**body, "routes": body["routes"][:1]})
        north = points[1][0] > mid_lat
        recorded = next(
            side
            for side, (lat, _) in VIA_POINTS.items()
            if side != "near" and (lat > mid_lat) == north
        )
        return httpx.Response(200, json=_body(f"via-{recorded}"))

    replay = Replay(respond)
    with time_machine.travel(RECORDED_NOW, tick=False), use_providers(routing=replay.provider()):
        response = client.post("/api/plan", plan_request(), content_type="application/json")

    assert response.status_code == 200, response.content
    body = response.json()
    assert route_ids(body) == {"r0", "via-left-0", "via-right-0"}
    assert body["notice"] is None
    direct, *via = replay.requests
    assert direct.url.params["maxAlternatives"] == "2"
    expected = {(w.lat, w.lon) for w in offset_waypoints(WOODRIDGE, DENVER)}
    sent = set()
    for request in via:
        assert request.url.params["maxAlternatives"] == "0"
        origin, waypoint, destination = _locations(request)
        assert origin == pytest.approx((WOODRIDGE.lat, WOODRIDGE.lon), abs=1e-4)
        assert destination == pytest.approx((DENVER.lat, DENVER.lon), abs=1e-4)
        sent.add(waypoint)
    assert len(sent) == 2
    for lat, lon in expected:
        assert any(abs(lat - s[0]) < 1e-4 and abs(lon - s[1]) < 1e-4 for s in sent)


# --- ensure_routes ---------------------------------------------------------------------


def test_ensure_routes_keeps_the_first_routes_first():
    provider = FewRoutes(direct=1)
    query = RouteQuery(
        origin=WOODRIDGE,
        destination=DENVER,
        depart_utc=datetime(2026, 12, 3, 14, tzinfo=UTC),
        gvw_kg=34_927,
    )
    first = asyncio.run(provider.routes(WOODRIDGE, DENVER, query.depart_utc, query.gvw_kg))

    routes, notice = asyncio.run(ensure_routes(provider, query, first))

    assert [r.id for r in routes] == ["r0", "via-left-0", "via-right-0"]
    assert notice is None
    for call in provider.calls[1:]:
        assert call["via"][0] in offset_waypoints(WOODRIDGE, DENVER)


def test_ensure_routes_with_no_routes_asks_nothing():
    provider = FewRoutes(direct=0)
    query = RouteQuery(origin=WOODRIDGE, destination=DENVER, depart_utc=RECORDED_NOW, gvw_kg=34_927)

    assert asyncio.run(ensure_routes(provider, query, [])) == ([], None)
    assert provider.calls == []
