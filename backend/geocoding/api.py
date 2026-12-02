"""GET /api/geocode/suggest (place autocomplete) and GET /api/geocode/timezone."""

from typing import Annotated

from django.http import HttpRequest
from ninja import Query, Router

from core.errors import ApiError, ErrorOut
from geocoding.providers.base import GeocodeError
from geocoding.rate_limit import check_rate_limit, client_ip
from geocoding.schemas import Suggestion, TimeZoneOut
from geocoding.service import suggest_places
from trip_plan.timezone import timezone_at

router = Router(tags=["geocode"])

UNAVAILABLE = "Location search unavailable"


@router.get(
    "/suggest",
    response={200: list[Suggestion], 429: ErrorOut, 502: ErrorOut},
    operation_id="suggestPlaces",
    summary="Place suggestions in the US and Canada",
)
async def suggest(
    request: HttpRequest,
    q: Annotated[str, Query(min_length=3, max_length=200, description="3 or more characters")],
) -> list[Suggestion]:
    await check_rate_limit(client_ip(request))
    try:
        return await suggest_places(q)
    except GeocodeError as exc:
        raise ApiError(502, "provider_failed", UNAVAILABLE) from exc


@router.get(
    "/timezone",
    response={200: TimeZoneOut, 429: ErrorOut},
    operation_id="originTimezone",
    summary="IANA time zone at a point (the origin's, for the Departure time)",
)
async def timezone(
    request: HttpRequest,
    lat: Annotated[float, Query(ge=-90, le=90)],
    lon: Annotated[float, Query(ge=-180, le=180)],
) -> TimeZoneOut:
    await check_rate_limit(client_ip(request), scope="timezone")
    return TimeZoneOut(timezone=timezone_at(lat, lon))
