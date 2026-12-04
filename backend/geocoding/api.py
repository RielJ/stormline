"""GET /api/geocode/suggest (place autocomplete), /reverse (a point picked on the map) and
/timezone."""

from typing import Annotated

from django.http import HttpRequest
from ninja import Router

# The function form: `ninja.Query` is an `Annotated` alias to type checkers, so calling it
# with constraints reads as an error there. At runtime both build the same Param.
from ninja.params.functions import Query

from core.errors import ApiError, ErrorOut
from geocoding.providers.base import GeocodeError, NotRecorded
from geocoding.rate_limit import check_rate_limit, client_ip
from geocoding.schemas import Suggestion, TimeZoneOut
from geocoding.service import reverse_place, suggest_places
from trip_plan.timezone import timezone_at
from trip_plan.validation import in_us_or_canada

router = Router(tags=["geocode"])

UNAVAILABLE = "Location search unavailable"
NO_PLACE = "No road near this point. Pick a spot closer to a town or a highway."
NOT_RECORDED = (
    "This demo runs on recorded data and has no place here. "
    "Search for a place instead, or start from a demo trip."
)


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
    "/reverse",
    response={200: Suggestion, 404: ErrorOut, 429: ErrorOut, 502: ErrorOut},
    operation_id="reversePlace",
    summary="The nearest drivable street to a point in the US or Canada",
)
async def reverse(
    request: HttpRequest,
    lat: Annotated[float, Query(ge=-90, le=90)],
    lon: Annotated[float, Query(ge=-180, le=180)],
) -> Suggestion:
    # Outside the US and Canada is answered here, before the rate limit or a provider call.
    if not in_us_or_canada(lat, lon):
        raise ApiError(404, "no_place", "Pick a point in the US or Canada.")
    await check_rate_limit(client_ip(request))
    try:
        place = await reverse_place(lat, lon)
    except NotRecorded as exc:
        raise ApiError(404, "no_place", NOT_RECORDED) from exc
    except GeocodeError as exc:
        raise ApiError(502, "provider_failed", UNAVAILABLE) from exc
    if place is None:
        raise ApiError(404, "no_place", NO_PLACE)
    return place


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
