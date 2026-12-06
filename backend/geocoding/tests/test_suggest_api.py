"""API seam: GET /api/geocode/suggest and GET /api/geocode/timezone."""

from pathlib import Path
from typing import Any

import pytest
import time_machine

from core.testing import use_providers
from geocoding.providers.fixture import FixtureGeocodeProvider
from geocoding.providers.photon import parse_photon
from geocoding.providers.tomtom_search import parse_tomtom_search
from geocoding.schemas import Suggestion
from geocoding.service import CACHE_TTL_S, FailoverGeocodeProvider
from geocoding.tests.test_failover import FakeProvider

FIXTURES = Path(__file__).parent / "fixtures"


def recorded_failover(photon_error: str | None = None) -> FailoverGeocodeProvider:
    """Photon and TomTom Search replaying the recordings; Photon fails when told to."""
    photon = FixtureGeocodeProvider(FIXTURES / "photon", parse=parse_photon)
    if photon_error:
        photon = FakeProvider("photon", error=photon_error)  # type: ignore[assignment]
    tomtom = FixtureGeocodeProvider(FIXTURES / "tomtom_search", parse=parse_tomtom_search)
    return FailoverGeocodeProvider(photon, tomtom)


def get(client, q: str, ip: str = "203.0.113.7"):
    return client.get("/api/geocode/suggest", {"q": q}, REMOTE_ADDR=ip)


def test_suggest_returns_us_and_canada_places_from_photon(client):
    with use_providers(geocode=recorded_failover()):
        response = get(client, "Woodridge")

    assert response.status_code == 200, response.content
    body = response.json()
    assert body[0] == {
        "label": "Woodridge, IL",
        "lat": 41.7563344,
        "lon": -88.045559,
        "country": "US",
    }
    assert {s["country"] for s in body} <= {"US", "CA"}


def test_suggest_falls_back_to_tomtom_when_photon_rate_limits(client):
    with use_providers(geocode=recorded_failover("Photon rate-limited the request.")):
        body = get(client, "woodridge").json()

    assert [s["label"] for s in body][:2] == ["Woodridge, IL", "Woodridge MB"]
    assert body[1]["country"] == "CA"


def test_a_place_outside_the_us_and_canada_has_no_suggestions(client):
    with use_providers(geocode=recorded_failover()):
        response = get(client, "Mexico City")

    assert response.status_code == 200
    assert response.json() == []


def test_suggest_drops_other_countries_even_if_a_provider_returns_them(client):
    class Leaky(FakeProvider):
        async def suggest(self, q, limit=5):
            leaked: dict[str, Any] = {
                "label": "Tijuana",
                "lat": 32.5,
                "lon": -117.0,
                "country": "MX",
            }
            return [Suggestion.model_construct(**leaked)]

    with use_providers(geocode=Leaky("leaky")):
        assert get(client, "tijuana").json() == []


def test_both_providers_failing_is_location_search_unavailable(client):
    failover = FailoverGeocodeProvider(
        FakeProvider("photon", error="Photon answered HTTP 503."),
        FakeProvider("tomtom_search", error="TomTom Search is not configured."),
    )
    with use_providers(geocode=failover):
        response = get(client, "woodridge")

    assert response.status_code == 502
    assert response.json() == {
        "code": "provider_failed",
        "message": "Location search unavailable",
        "field": None,
    }


@pytest.mark.parametrize("q", ["", "wo", "  "])
def test_queries_under_three_characters_are_rejected(client, q):
    provider = FakeProvider("photon")
    with use_providers(geocode=provider):
        response = get(client, q)

    assert response.status_code == 422
    assert provider.calls == []


def test_suggestions_are_cached_for_24_hours(client):
    provider = FakeProvider(
        "photon", [Suggestion(label="Woodridge, IL", lat=41.75, lon=-88.05, country="US")]
    )
    with (
        use_providers(geocode=provider),
        time_machine.travel("2026-12-03T12:00Z", tick=False) as traveller,
    ):
        assert get(client, "Woodridge").status_code == 200
        assert get(client, "  woodridge ").status_code == 200
        assert provider.calls == ["woodridge"]

        traveller.shift(CACHE_TTL_S - 60)
        get(client, "woodridge")
        assert provider.calls == ["woodridge"]

        traveller.shift(120)
        get(client, "woodridge")
        assert provider.calls == ["woodridge", "woodridge"]


def test_failures_are_not_cached(client):
    provider = FakeProvider("photon", error="down")
    with use_providers(geocode=provider):
        get(client, "woodridge")
        provider.error = None
        assert get(client, "woodridge").status_code == 200
    assert len(provider.calls) == 2


def test_suggest_is_rate_limited_per_ip(client, monkeypatch):
    # A small limit keeps the test fast; the limit is read per call (see below).
    monkeypatch.setattr("geocoding.rate_limit.LIMIT", 2)
    with (
        use_providers(geocode=FakeProvider("photon")),
        time_machine.travel("2026-12-03T12:00:05Z", tick=False),
    ):
        for _ in range(2):
            assert get(client, "woodridge", ip="198.51.100.1").status_code == 200
        limited = get(client, "woodridge", ip="198.51.100.1")
        other_ip = get(client, "woodridge", ip="198.51.100.2")

    assert limited.status_code == 429
    assert limited.json()["code"] == "rate_limited"
    assert other_ip.status_code == 200


def test_rate_limit_resets_in_the_next_window(client, monkeypatch):
    monkeypatch.setattr("geocoding.rate_limit.LIMIT", 2)
    with (
        use_providers(geocode=FakeProvider("photon")),
        time_machine.travel("2026-12-03T12:00:05Z", tick=False) as traveller,
    ):
        for _ in range(3):
            get(client, "woodridge", ip="198.51.100.3")
        assert get(client, "woodridge", ip="198.51.100.3").status_code == 429
        traveller.shift(60)
        assert get(client, "woodridge", ip="198.51.100.3").status_code == 200


@pytest.mark.parametrize(
    ("lat", "lon", "zone"),
    [
        (41.747, -88.0503, "America/Chicago"),
        (39.7392, -104.9903, "America/Denver"),
        (43.6532, -79.3832, "America/Toronto"),
    ],
)
def test_timezone_of_a_point(client, lat, lon, zone):
    with use_providers():
        response = client.get("/api/geocode/timezone", {"lat": lat, "lon": lon})

    assert response.status_code == 200
    assert response.json() == {"timezone": zone}


def test_timezone_rejects_out_of_range_coordinates(client):
    with use_providers():
        assert client.get("/api/geocode/timezone", {"lat": 95, "lon": 0}).status_code == 422


def test_fixture_mode_replays_the_recordings_through_the_failover(client):
    with use_providers():
        body = get(client, "Woodridge").json()
    assert body[0]["label"] == "Woodridge, IL"


def test_rate_limit_reads_the_limit_per_call(client, monkeypatch):
    # The E2E launcher (e2e/serve.py) raises LIMIT after import so Playwright's many
    # requests from 127.0.0.1 are never throttled; that only works if it is read per call.
    monkeypatch.setattr("geocoding.rate_limit.LIMIT", 2)
    with (
        use_providers(geocode=FakeProvider("photon")),
        time_machine.travel("2026-12-03T12:00:05Z", tick=False),
    ):
        codes = [get(client, "woodridge", ip="198.51.100.4").status_code for _ in range(3)]

    assert codes == [200, 200, 429]
