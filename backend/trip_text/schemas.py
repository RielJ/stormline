"""POST /api/trip/interpret request and response, and the extraction schema every provider
returns (spec: AI backend contract).

The extraction holds strings, numbers and enums only: never coordinates, provider IDs or a
final Trip. Every key is required (a value may be null) and no other key is allowed, so
`Extraction.model_json_schema()` is a strict JSON Schema a model can be held to.
"""

from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from core.api_model import ResponseModel
from trip_plan.schemas import IntervalMi, Place

UnitSystem = Literal["us", "metric"]
"""The global units preference: "us" shows mi and lb, "metric" shows km and kg."""

ProviderSource = Literal["groq", "workers_ai", "rules"]
"""Which provider produced the extraction. "rules" is the deterministic fallback."""

TripField = Literal[
    "origin",
    "destination",
    "departure_local",
    "load_lb",
    "interval_mi",
    "hos",
    "hos_driven_h",
    "hos_since_break_h",
    "units",
]
"""A Trip field. The names match `PlanRequest` and the `field` of a 400 `invalid_trip`."""

LoadUnit = Literal["lb", "kg", "t", "ton"]
"""A unit the text may give a load in: t is a metric tonne, ton a US short ton (2,000 lb)."""

WeightUnit = Literal["lb", "kg"]
"""A unit the app can show a Load weight in."""

DepartureDay = Literal[
    "today",
    "tomorrow",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
]

PlaceStatus = Literal["missing", "matched", "ambiguous", "not_found", "unavailable"]


# ---------------------------------------------------------------- request


class AdvancedTripSettings(BaseModel):
    """The draft's current Trip details. Values the text does not mention keep these."""

    interval_mi: IntervalMi
    hos: bool
    hos_driven_h: float
    hos_since_break_h: float


class InterpretRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500, description="The Trip description")
    now: AwareDatetime = Field(
        description="The user's current time with its offset; relative wording such as "
        '"tomorrow" or "in 2 hours" is read from it'
    )
    units: UnitSystem = Field(description="The global units preference")
    advanced: AdvancedTripSettings


# ---------------------------------------------------------------- extraction


class Extraction(BaseModel):
    """What a provider reads from the text. Null means the text does not say."""

    model_config = ConfigDict(extra="forbid")

    origin: str | None = Field(description="Origin place text as written, e.g. 'Woodridge, IL'")
    destination: str | None = Field(description="Destination place text as written")
    load_value: float | None = Field(description="Load weight number, e.g. 42000 for '42k lb'")
    load_unit: LoadUnit | None = Field(
        description="Unit of load_value; null when the text gives a bare number"
    )
    departure_in_minutes: float | None = Field(
        description="Minutes from now for relative departures: 0 for 'now', 120 for 'in 2 hours'"
    )
    departure_day: DepartureDay | None = Field(description="Named departure day, e.g. 'tomorrow'")
    departure_date: str | None = Field(description="Calendar departure date as YYYY-MM-DD")
    departure_time: str | None = Field(description="Departure time of day as 24-hour HH:MM")
    interval_value: float | None = Field(description="Sampling interval number")
    interval_unit: Literal["mi", "km"] | None = Field(description="Unit of interval_value")
    hos: Literal["on", "off"] | None = Field(description="Hours of Service switched on or off")
    hos_driven_h: float | None = Field(description="Hours already driven in the current shift")
    hos_since_break_h: float | None = Field(description="Hours driven since the last Break")
    units: UnitSystem | None = Field(description="Units the text asks for: 'us' or 'metric'")


# ---------------------------------------------------------------- response


class PlaceCandidate(ResponseModel):
    """A geocoding result. Its coordinates come from the geocoding service, never a model."""

    label: str
    lat: float
    lon: float
    country: Literal["US", "CA"]
    timezone: str = Field(description="IANA time zone at the candidate")
    departure_local: str | None = Field(
        description="Origin candidates only: the Departure time read in this candidate's "
        "time zone, YYYY-MM-DDTHH:mm. Null for destinations or when the text gives none."
    )
    departure_error: str | None = Field(
        description="Origin candidates only: why that Departure time is invalid from here"
    )


class PlaceMatch(ResponseModel):
    text: str | None = Field(description="Place text from the interpretation")
    status: PlaceStatus = Field(
        description="missing: the text names no place; matched: one candidate, selected in "
        "the proposal; ambiguous: several, the user must choose; not_found: none; "
        "unavailable: location search failed"
    )
    candidates: list[PlaceCandidate] = Field(description="Up to five, best first")


class LoadDisplay(ResponseModel):
    value: float = Field(description="The load in the unit the user gave it in")
    unit: WeightUnit


class TripProposal(ResponseModel):
    """The proposed Trip. Null is unknown: missing, unresolved or invalid."""

    origin: Place | None = Field(description="Set only when exactly one candidate matched")
    destination: Place | None
    departure_local: str | None = Field(
        description="Origin-local wall clock, YYYY-MM-DDTHH:mm; for an ambiguous origin, "
        "read each candidate's departure_local"
    )
    load_lb: float | None = Field(description="Load weight in pounds, for validation")
    load_display: LoadDisplay | None
    interval_mi: IntervalMi | None
    hos: bool | None
    hos_driven_h: float | None
    hos_since_break_h: float | None
    units: UnitSystem


class InvalidField(ResponseModel):
    field: TripField
    message: str = Field(description="Safe to show the user")


class InterpretResponse(ResponseModel):
    request_id: str = Field(description="Also in the server logs for this interpretation")
    source: ProviderSource
    proposal: TripProposal
    origin: PlaceMatch
    destination: PlaceMatch
    from_text: list[TripField] = Field(description="Fields whose value came from the text")
    missing: list[TripField] = Field(description="Required fields the text does not give")
    invalid: list[InvalidField]
