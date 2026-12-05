"""Trip interpretation (spec: AI backend contract).

    response = await interpret_trip(request, request_id=new_request_id())

1. extract     ask each provider in order (`trip_text.providers`: Groq, Workers AI, then
               the rules) until one answers; a timeout, 429, refusal, malformed reply or
               any other failure moves on to the next, and the rules never fail
2. geocode     origin and destination text through `geocoding.service.suggest_places`
3. resolve     the load to pounds, the Sampling interval to miles, the Departure time to
               each origin candidate's wall clock; unmentioned Trip details keep the
               request's settings
4. validate    every known value with `trip_plan.validation.validate_trip`
5. report      missing fields, invalid fields, the provider source and the candidates

Nothing here is cached: the text and the proposal never reach the shared cache (only the
place text, through the geocoding service's own cache, as place search stores it). Logs
carry the request ID, provider, latency and outcome, never the text or a proposal value.
"""

import asyncio
import logging
import time
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from core.errors import ApiError
from geocoding.providers.base import GeocodeError
from geocoding.schemas import Suggestion
from geocoding.service import suggest_places
from trip_plan.schemas import IntervalMi, Place, PlanRequest
from trip_plan.timezone import timezone_at
from trip_plan.validation import validate_trip
from trip_text import rules
from trip_text.providers import TripTextProvider, trip_text_providers
from trip_text.providers.openai_chat import RemoteError
from trip_text.schemas import (
    Extraction,
    InterpretRequest,
    InterpretResponse,
    InvalidField,
    LoadDisplay,
    PlaceCandidate,
    PlaceMatch,
    PlaceStatus,
    ProviderSource,
    TripField,
    TripProposal,
)

logger = logging.getLogger("trip_text")

MAX_CANDIDATES = 5
UNAVAILABLE = "Trip interpretation is unavailable. Fill in the Trip in Map mode."
# Stands in for a field that is not being checked, so `validate_trip` (which stops at the
# first failure) reports one field at a time. Lebanon, KS: inside the US, America/Chicago.
NEUTRAL_PLACE = Place(label="Lebanon, KS", lat=39.8097, lon=-98.5556)

PlaceRole = Literal["origin", "destination"]


def new_request_id() -> str:
    return uuid.uuid4().hex


def log_outcome(
    request_id: str, provider: ProviderSource | None, outcome: str, started: float
) -> None:
    latency_ms = (time.perf_counter() - started) * 1000
    logger.info(
        "trip_text request_id=%s provider=%s outcome=%s latency_ms=%.0f",
        request_id,
        provider,
        outcome,
        latency_ms,
        extra={
            "request_id": request_id,
            "provider": provider,
            "outcome": outcome,
            "latency_ms": latency_ms,
        },
    )


async def interpret_trip(
    req: InterpretRequest,
    *,
    request_id: str,
    providers: Sequence[TripTextProvider] | None = None,
    now: datetime | None = None,
) -> InterpretResponse:
    """Interpret `req.text` into a proposal. `now` is the server clock that validation
    reads, as planning will; relative wording is read from the user's `req.now`."""
    started = time.perf_counter()
    now = now or datetime.now(UTC)
    ex, source = await _extract(req, request_id, providers or trip_text_providers())
    (origin_status, origin_found), (dest_status, dest_found) = await asyncio.gather(
        _geocode(ex.origin), _geocode(ex.destination)
    )
    builder = _ProposalBuilder(req, ex, now)
    origin = builder.place_match("origin", ex.origin, origin_status, origin_found)
    destination = builder.place_match("destination", ex.destination, dest_status, dest_found)
    response = InterpretResponse(
        request_id=request_id,
        source=source,
        proposal=builder.proposal(origin, destination),
        origin=origin,
        destination=destination,
        from_text=_from_text(ex),
        missing=_missing(ex),
        invalid=builder.invalid,
    )
    log_outcome(request_id, source, "interpreted", started)
    return response


async def _extract(
    req: InterpretRequest, request_id: str, providers: Sequence[TripTextProvider]
) -> tuple[Extraction, ProviderSource]:
    for provider in providers:
        started = time.perf_counter()
        try:
            extraction = await provider.extract(req.text, now=req.now)
        except Exception as exc:  # any failure moves on to the next provider
            # A remote provider's fixed outcome, else the exception type: a message could
            # quote the text or the reply.
            reason = exc.outcome if isinstance(exc, RemoteError) else type(exc).__name__
            log_outcome(request_id, provider.name, f"error:{reason}", started)
            continue
        log_outcome(request_id, provider.name, "ok", started)
        return extraction, provider.name
    raise ApiError(502, "provider_failed", UNAVAILABLE)


async def _geocode(text: str | None) -> tuple[PlaceStatus, list[Suggestion]]:
    if text is None:
        return "missing", []
    try:
        found = await suggest_places(text, limit=MAX_CANDIDATES)
    except GeocodeError:
        return "unavailable", []
    if not found:
        return "not_found", []
    return ("matched" if len(found) == 1 else "ambiguous"), found[:MAX_CANDIDATES]


def _from_text(ex: Extraction) -> list[TripField]:
    given: dict[TripField, bool] = {
        "origin": ex.origin is not None,
        "destination": ex.destination is not None,
        "departure_local": rules.departure_mentioned(ex),
        "load_lb": ex.load_value is not None,
        "interval_mi": ex.interval_value is not None,
        "hos": ex.hos is not None,
        "hos_driven_h": ex.hos_driven_h is not None,
        "hos_since_break_h": ex.hos_since_break_h is not None,
        "units": ex.units is not None,
    }
    return [field for field, yes in given.items() if yes]


def _missing(ex: Extraction) -> list[TripField]:
    """Required fields the text does not give. Trip details always have a value."""
    missing: list[TripField] = []
    if ex.origin is None:
        missing.append("origin")
    if ex.destination is None:
        missing.append("destination")
    if not rules.departure_mentioned(ex):
        missing.append("departure_local")
    if ex.load_value is None:
        missing.append("load_lb")
    return missing


def _wall_clock(value: datetime) -> str:
    return value.strftime("%Y-%m-%dT%H:%M")


def _as_place(candidate: PlaceCandidate) -> Place:
    return Place(label=candidate.label, lat=candidate.lat, lon=candidate.lon)


class _ProposalBuilder:
    """Resolves the extraction against the request and collects every invalid field."""

    def __init__(self, req: InterpretRequest, ex: Extraction, now: datetime) -> None:
        self.req = req
        self.ex = ex
        self.now = now
        self.units = ex.units or req.units
        self.invalid: list[InvalidField] = []

    # ------------------------------------------------------------ validation

    def _trip_error(
        self,
        *,
        origin: Place | None = None,
        destination: Place | None = None,
        departure_local: str | None = None,
        load_lb: float = 0,
        hos_driven_h: float = 0,
        hos_since_break_h: float = 0,
    ) -> InvalidField | None:
        """The first `validate_trip` failure. Unchecked fields hold values that pass."""
        origin = origin or NEUTRAL_PLACE
        if departure_local is None:
            zone = ZoneInfo(timezone_at(origin.lat, origin.lon))
            departure_local = _wall_clock((self.now + timedelta(hours=1)).astimezone(zone))
        trip = PlanRequest(
            origin=origin,
            destination=destination or NEUTRAL_PLACE,
            departure_local=datetime.fromisoformat(departure_local),
            load_lb=load_lb,
            hos_driven_h=hos_driven_h,
            hos_since_break_h=hos_since_break_h,
        )
        try:
            validate_trip(trip, self.now)
        except ApiError as exc:
            return InvalidField.model_validate(
                {"field": exc.body.field, "message": exc.body.message}
            )
        return None

    def _add(self, error: InvalidField | None) -> None:
        if error is not None:
            self.invalid.append(error)

    # ------------------------------------------------------------ places

    def place_match(
        self, role: PlaceRole, text: str | None, status: PlaceStatus, found: list[Suggestion]
    ) -> PlaceMatch:
        candidates = [self._candidate(role, s) for s in found]
        if status == "not_found":
            self._add(
                InvalidField(field=role, message=f'No place in the US or Canada matches "{text}".')
            )
        elif status == "unavailable":
            self._add(
                InvalidField(
                    field=role,
                    message=f"Location search is unavailable, so the {role} has no "
                    "candidates. Try again, or set it in Map mode.",
                )
            )
        elif status == "matched":
            place = _as_place(candidates[0])
            self._add(
                self._trip_error(origin=place)
                if role == "origin"
                else self._trip_error(destination=place)
            )
        return PlaceMatch(text=text, status=status, candidates=candidates)

    def _candidate(self, role: PlaceRole, found: Suggestion) -> PlaceCandidate:
        tz = timezone_at(found.lat, found.lon)
        departure_local = departure_error = None
        if role == "origin":
            departure = rules.resolve_departure(self.ex, now=self.req.now, tz=tz)
            departure_local, departure_error = departure.local, departure.error
            if departure_local is not None:
                place = Place(label=found.label, lat=found.lat, lon=found.lon)
                error = self._trip_error(origin=place, departure_local=departure_local)
                departure_error = error.message if error else None
        return PlaceCandidate(
            label=found.label,
            lat=found.lat,
            lon=found.lon,
            country=found.country,
            timezone=tz,
            departure_local=departure_local,
            departure_error=departure_error,
        )

    # ------------------------------------------------------------ the proposal

    def proposal(self, origin: PlaceMatch, destination: PlaceMatch) -> TripProposal:
        origin_place = _as_place(origin.candidates[0]) if origin.status == "matched" else None
        dest_place = (
            _as_place(destination.candidates[0]) if destination.status == "matched" else None
        )
        load_lb, load_display = self._load()
        hos_driven_h, hos_since_break_h = self._hours()
        return TripProposal(
            origin=origin_place,
            destination=dest_place,
            departure_local=self._departure(origin),
            load_lb=load_lb,
            load_display=load_display,
            interval_mi=self._interval(),
            hos=self.req.advanced.hos if self.ex.hos is None else self.ex.hos == "on",
            hos_driven_h=hos_driven_h,
            hos_since_break_h=hos_since_break_h,
            units=self.units,
        )

    def _departure(self, origin: PlaceMatch) -> str | None:
        """The selected origin's Departure time; a calendar date and time needs no origin."""
        if origin.status == "matched":
            selected = origin.candidates[0]
            if selected.departure_error:
                self._add(InvalidField(field="departure_local", message=selected.departure_error))
            return selected.departure_local
        departure = rules.resolve_departure(self.ex, now=self.req.now, tz=None)
        if departure.error:
            self._add(InvalidField(field="departure_local", message=departure.error))
        return departure.local

    def _load(self) -> tuple[float | None, LoadDisplay | None]:
        if self.ex.load_value is None:
            return None, None
        # A bare number ("load 42000") is in the units the user sees.
        unit = self.ex.load_unit or ("lb" if self.units == "us" else "kg")
        load_lb = rules.load_to_lb(self.ex.load_value, unit)
        value, display_unit = rules.load_display(self.ex.load_value, unit)
        error = self._trip_error(load_lb=load_lb)
        if error:
            self._add(error)
            return None, LoadDisplay(value=value, unit=display_unit)
        return load_lb, LoadDisplay(value=value, unit=display_unit)

    def _interval(self) -> IntervalMi | None:
        if self.ex.interval_value is None:
            return self.req.advanced.interval_mi
        unit = self.ex.interval_unit or ("mi" if self.units == "us" else "km")
        interval = rules.interval_to_mi(self.ex.interval_value, unit)
        if interval is None:
            self._add(InvalidField(field="interval_mi", message=rules.interval_message(self.units)))
        return interval

    def _hours(self) -> tuple[float | None, float | None]:
        driven = self.ex.hos_driven_h
        since_break = self.ex.hos_since_break_h
        driven = self.req.advanced.hos_driven_h if driven is None else driven
        since_break = self.req.advanced.hos_since_break_h if since_break is None else since_break
        error = self._trip_error(hos_driven_h=driven, hos_since_break_h=since_break)
        if error is None:
            return driven, since_break
        self._add(error)
        return (None, since_break) if error.field == "hos_driven_h" else (driven, None)
