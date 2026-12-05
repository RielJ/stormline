"""The Ninja API: mounts every feature's router under /api."""

from django.http import HttpRequest, HttpResponse
from ninja import NinjaAPI, Router, Schema

from core.errors import ApiError
from geocoding.api import router as geocode_router
from heatmap.api import router as heatmap_router
from trip_plan.api import router as plan_router
from trip_text.api import router as trip_text_router

api = NinjaAPI(
    title="Weather-Aware Truck Routing API",
    version="1.0.0",
    description="Plans truck Routes and grades the weather risk along each one.",
)


class HealthOut(Schema):
    status: str


health_router = Router(tags=["health"])


@health_router.get("", response=HealthOut, operation_id="health")
def health(request: HttpRequest) -> HealthOut:
    return HealthOut(status="ok")


@api.exception_handler(ApiError)
def on_api_error(request: HttpRequest, exc: ApiError) -> HttpResponse:
    response = api.create_response(request, exc.body.model_dump(), status=exc.status)
    if exc.retry_after_s is not None:
        response["Retry-After"] = str(exc.retry_after_s)
    return response


api.add_router("/health", health_router)
api.add_router("/plan", plan_router)
api.add_router("/trip", trip_text_router)
api.add_router("/geocode", geocode_router)
api.add_router("/heatmap", heatmap_router)
