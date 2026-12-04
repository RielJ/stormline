"""Domain errors that the API turns into `ErrorOut` responses (see config/api.py)."""

from typing import Literal

from core.api_model import ResponseModel

ErrorCode = Literal[
    "invalid_trip",
    "invalid_plan_id",
    "no_route",
    "routing_failed",
    "provider_failed",
    "rate_limited",
    "no_place",
]


class ErrorOut(ResponseModel):
    code: ErrorCode
    message: str
    field: str | None = None


class ApiError(Exception):
    def __init__(
        self, status: int, code: ErrorCode, message: str, field: str | None = None
    ) -> None:
        super().__init__(message)
        self.status = status
        self.body = ErrorOut(code=code, message=message, field=field)
