"""POST /api/trip/interpret: a Trip description in, a Trip proposal to review out."""

import time

from django.http import HttpRequest
from ninja import Router

from core.errors import ApiError, ErrorOut, RateLimitedOut
from geocoding.rate_limit import client_ip
from trip_text.rate_limit import check_rate_limit
from trip_text.schemas import InterpretRequest, InterpretResponse
from trip_text.service import interpret_trip, log_outcome, new_request_id

router = Router(tags=["trip"])


@router.post(
    "/interpret",
    response={200: InterpretResponse, 429: RateLimitedOut, 502: ErrorOut},
    operation_id="interpretTrip",
    summary="Read a Trip description into a proposal with place candidates",
)
async def interpret(request: HttpRequest, body: InterpretRequest) -> InterpretResponse:
    request_id = new_request_id()
    started = time.perf_counter()
    try:
        await check_rate_limit(client_ip(request))
    except ApiError:
        log_outcome(request_id, None, "rate_limited", started)
        raise
    return await interpret_trip(body, request_id=request_id)
