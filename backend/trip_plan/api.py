"""POST /api/plan."""

from django.http import HttpRequest
from ninja import Router

from core.errors import ErrorOut
from trip_plan.schemas import PlanRequest, PlanResponse
from trip_plan.service import build_trip_plan

router = Router(tags=["plan"])


@router.post(
    "",
    response={200: PlanResponse, 400: ErrorOut, 502: ErrorOut},
    operation_id="createPlan",
    summary="Plan a Trip",
)
async def create_plan(request: HttpRequest, payload: PlanRequest) -> PlanResponse:
    return await build_trip_plan(payload)
