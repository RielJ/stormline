"""Domain errors that the API turns into `ErrorOut` responses (see config/api.py)."""

from typing import Literal

from pydantic import Field

from core.api_model import ResponseModel

ErrorCode = Literal[
    "invalid_trip",
    "invalid_plan_id",
    "no_route",
    "routing_failed",
    "provider_failed",
    "rate_limited",
    "no_place",
    # Fixture mode only: the recorded data has no answer for this point.
    "not_recorded",
]


class ErrorOut(ResponseModel):
    code: ErrorCode
    message: str
    field: str | None = None


class RateLimitedOut(ErrorOut):
    """A 429 that says when to retry. The same value is in the Retry-After header, which a
    cross-origin page can read only when CORS exposes it, so the body carries it too."""

    retry_after_s: int = Field(description="Seconds until the next request is allowed")


class ApiError(Exception):
    def __init__(
        self,
        status: int,
        code: ErrorCode,
        message: str,
        field: str | None = None,
        *,
        retry_after_s: int | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.retry_after_s = retry_after_s
        self.body: ErrorOut = (
            ErrorOut(code=code, message=message, field=field)
            if retry_after_s is None
            else RateLimitedOut(
                code=code, message=message, field=field, retry_after_s=retry_after_s
            )
        )
