"""Geocoding shapes."""

from typing import Literal

from pydantic import Field

from core.api_model import ResponseModel

Country = Literal["US", "CA"]


class Suggestion(ResponseModel):
    label: str
    lat: float
    lon: float
    country: Country


class TimeZoneOut(ResponseModel):
    timezone: str = Field(description='IANA time zone at the point; "UTC" when none is found')
