"""GET /api/geocode/reverse: the nearest drivable street to a point picked on the map."""

import asyncio
import json
from pathlib import Path

from core.testing import use_providers
from geocoding.providers.base import GeocodeError, NotRecorded
from geocoding.providers.fixture import FixtureGeocodeProvider
from geocoding.providers.photon import parse_photon, parse_photon_reverse
from geocoding.providers.tomtom_search import parse_tomtom_reverse, parse_tomtom_search
from geocoding.schemas import Suggestion
from geocoding.service import FailoverGeocodeProvider
from geocoding.tests.test_failover import FakeProvider

FIXTURES = Path(__file__).parent / "fixtures"
REVERSE = FIXTURES / "photon" / "reverse"

SALINA = Suggestion(label="Salina, KS", lat=38.840527, lon=-97.6107704, country="US")


def recorded(name: str) -> object:
    return json.loads((REVERSE / name).read_text(encoding="utf-8"))


def recorded_failover() -> FailoverGeocodeProvider:
    return FailoverGeocodeProvider(
        FixtureGeocodeProvider(
            FIXTURES / "photon", parse=parse_photon, parse_reverse=parse_photon_reverse
        ),
        FixtureGeocodeProvider(FIXTURES / "tomtom_search", parse=parse_tomtom_search),
    )


def get(client, lat: float, lon: float, ip: str = "203.0.113.9"):
    return client.get("/api/geocode/reverse", {"lat": lat, "lon": lon}, REMOTE_ADDR=ip)


# ------------------------------------------------------------------ Photon parser


def test_photon_street_in_a_city_is_labelled_by_the_city_at_the_street_point():
    place = parse_photon_reverse(recorded("38.84,-97.61.json"))

    assert place is not None
    assert place.label == "Salina, KS"
    # The street's point, not the click: routing then starts on a road.
    assert (place.lat, place.lon) == (38.840527, -97.6107704)


def test_photon_rural_road_is_labelled_by_road_and_county():
    place = parse_photon_reverse(recorded("37.20,-100.90.json"))

    assert place is not None
    assert place.label == "County Road I, Seward County, KS"


def test_photon_with_no_street_nearby_is_none():
    assert parse_photon_reverse(recorded("39.30,-116.90.json")) is None


def test_photon_street_outside_the_us_and_canada_is_none():
    body = recorded("38.84,-97.61.json")
    assert isinstance(body, dict)
    body["features"][0]["properties"]["countrycode"] = "MX"

    assert parse_photon_reverse(body) is None


# ------------------------------------------------------------------ TomTom parser


def test_tomtom_street_is_labelled_by_municipality_and_state():
    body = {
        "addresses": [
            {
                "address": {
                    "streetName": "West Iron Avenue",
                    "municipality": "Salina",
                    "countrySubdivision": "KS",
                    "countrySecondarySubdivision": "Saline",
                    "countryCode": "US",
                },
                "position": "38.840500,-97.610800",
            }
        ]
    }

    assert parse_tomtom_reverse(body) == Suggestion(
        label="Salina, KS", lat=38.8405, lon=-97.6108, country="US"
    )


def test_tomtom_geography_without_a_street_is_none():
    body = {
        "addresses": [
            {
                "address": {"countrySubdivision": "NV", "countryCode": "US"},
                "position": "39.300000,-116.900000",
            }
        ]
    }

    assert parse_tomtom_reverse(body) is None


# ------------------------------------------------------------------ failover


def test_reverse_falls_back_to_tomtom_when_photon_fails():
    class Photon(FakeProvider):
        async def reverse(self, lat, lon):
            raise GeocodeError("Photon rate-limited the request.")

    class TomTom(FakeProvider):
        async def reverse(self, lat, lon):
            return SALINA

    failover = FailoverGeocodeProvider(Photon("photon"), TomTom("tomtom_search"))

    assert asyncio.run(failover.reverse(38.84, -97.61)) == SALINA


def test_photon_finding_no_street_is_an_answer_not_a_failure():
    class TomTom(FakeProvider):
        async def reverse(self, lat, lon):
            raise AssertionError("TomTom must not be asked")

    failover = FailoverGeocodeProvider(
        FixtureGeocodeProvider(
            FIXTURES / "photon", parse=parse_photon, parse_reverse=parse_photon_reverse
        ),
        TomTom("tomtom_search"),
    )

    assert asyncio.run(failover.reverse(39.3, -116.9)) is None


# ------------------------------------------------------------------ API


def test_reverse_returns_the_nearest_street_as_a_place(client):
    with use_providers(geocode=recorded_failover()):
        response = get(client, 38.84, -97.61)

    assert response.status_code == 200, response.content
    assert response.json() == SALINA.model_dump()


def test_reverse_with_no_road_nearby_is_a_404_no_place(client):
    with use_providers(geocode=recorded_failover()):
        response = get(client, 39.3, -116.9)

    assert response.status_code == 404
    assert response.json()["code"] == "no_place"


def test_a_point_with_no_recording_is_not_recorded_rather_than_no_road():
    """Fixture mode knows only recorded points; a miss must not read as "no road here"."""
    provider = FixtureGeocodeProvider(
        FIXTURES / "photon", parse=parse_photon, parse_reverse=parse_photon_reverse
    )
    try:
        asyncio.run(provider.reverse(38.627, -90.199))  # downtown St. Louis
    except NotRecorded:
        return
    raise AssertionError("expected NotRecorded")


def test_reverse_at_an_unrecorded_point_is_a_404_not_recorded(client):
    # Not "no road here": the recorded data just has no answer, so the pin keeps its
    # coordinate and the editor shows no note (not_recorded).
    with use_providers(geocode=recorded_failover()):
        response = get(client, 38.627, -90.199)

    assert response.status_code == 404
    assert response.json()["code"] == "not_recorded"


def test_reverse_outside_the_us_and_canada_is_a_404_without_asking_a_provider(client):
    class Unasked(FakeProvider):
        async def reverse(self, lat, lon):
            raise AssertionError("no provider call for a point outside the US and Canada")

    with use_providers(geocode=Unasked("unasked")):
        response = get(client, 48.85, 2.35)  # Paris

    assert response.status_code == 404
    assert response.json()["code"] == "no_place"


def test_reverse_when_every_provider_fails_is_a_502(client):
    class Down(FakeProvider):
        async def reverse(self, lat, lon):
            raise GeocodeError("down")

    with use_providers(geocode=Down("down")):
        response = get(client, 38.84, -97.61)

    assert response.status_code == 502
    assert response.json()["code"] == "provider_failed"
