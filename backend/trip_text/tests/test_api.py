"""API seam: POST /api/trip/interpret."""

import json
import pickle
from pathlib import Path
from typing import Any

import time_machine
from django.core.cache import cache

from core.testing import RECORDED_NOW, use_providers
from geocoding.providers.fixture import FixtureGeocodeProvider
from geocoding.tests.test_failover import FakeProvider

GEOCODE = Path(__file__).parent / "fixtures" / "geocode"
TEXT = "Haul 42,000 lb from Woodridge, IL to Denver, CO tomorrow at 6 AM"


def body(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "text": TEXT,
        "now": "2026-12-03T06:00:00-06:00",
        "units": "us",
        "advanced": {"interval_mi": 25, "hos": True, "hos_driven_h": 0, "hos_since_break_h": 0},
    }
    payload.update(overrides)
    return payload


def post(client, payload: dict[str, Any], ip: str = "203.0.113.20"):
    return client.post(
        "/api/trip/interpret", payload, content_type="application/json", REMOTE_ADDR=ip
    )


def test_interpret_returns_a_proposal_with_candidates(client):
    with (
        use_providers(geocode=FixtureGeocodeProvider(GEOCODE)),
        time_machine.travel(RECORDED_NOW, tick=False),
    ):
        response = post(client, body())

    assert response.status_code == 200, response.content
    data = response.json()
    assert data["source"] == "rules"
    assert data["request_id"]
    assert data["proposal"] == {
        "origin": {"label": "Woodridge, IL", "lat": 41.747, "lon": -88.0503},
        "destination": {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
        "departure_local": "2026-12-04T06:00",
        "load_lb": 42000,
        "load_display": {"value": 42000, "unit": "lb"},
        "interval_mi": 25,
        "hos": True,
        "hos_driven_h": 0,
        "hos_since_break_h": 0,
        "units": "us",
    }
    assert data["origin"]["candidates"][0]["timezone"] == "America/Chicago"
    assert data["missing"] == []
    assert data["invalid"] == []


def test_the_fixture_mode_geocoder_replays_the_recordings(client):
    # The geocoding service in fixture mode, as the E2E backend runs it.
    with use_providers(), time_machine.travel(RECORDED_NOW, tick=False):
        response = post(client, body(text="woodridge to nowhere-recorded"))

    assert response.status_code == 200
    data = response.json()
    assert data["origin"]["status"] == "ambiguous"
    assert data["origin"]["candidates"][0]["label"] == "Woodridge, IL"
    assert len(data["origin"]["candidates"]) <= 5
    assert data["destination"]["status"] == "not_found"


def test_a_geocoding_failure_answers_200_with_unresolved_places(client):
    with (
        use_providers(geocode=FakeProvider("photon", error="down")),
        time_machine.travel(RECORDED_NOW, tick=False),
    ):
        response = post(client, body())

    assert response.status_code == 200
    data = response.json()
    assert data["origin"] == {"text": "Woodridge, IL", "status": "unavailable", "candidates": []}
    assert data["proposal"]["origin"] is None


def test_text_is_limited_to_500_characters(client):
    with use_providers(geocode=FixtureGeocodeProvider(GEOCODE)):
        assert post(client, body(text="a" * 501)).status_code == 422
        assert post(client, body(text="")).status_code == 422
        assert post(client, body(text="a" * 500)).status_code == 200


def test_now_must_carry_an_offset(client):
    with use_providers(geocode=FixtureGeocodeProvider(GEOCODE)):
        assert post(client, body(now="2026-12-03T06:00:00")).status_code == 422


def test_the_shared_cache_never_holds_the_text_or_the_proposal(client):
    with (
        use_providers(geocode=FixtureGeocodeProvider(GEOCODE)),
        time_machine.travel(RECORDED_NOW, tick=False),
    ):
        assert post(client, body()).status_code == 200
        # LocMemCache keeps pickled values: read every entry, keys included.
        entries = cache._cache.items()
        stored = {key: pickle.loads(value) for key, value in entries}

    dumped = json.dumps(stored, default=str) + " ".join(stored)
    assert TEXT not in dumped
    assert "Haul" not in dumped
    assert "42000" not in dumped and "42,000" not in dumped


def test_the_endpoint_is_in_the_openapi_schema(client):
    schema = client.get("/api/openapi.json").json()
    operation = schema["paths"]["/api/trip/interpret"]["post"]

    assert operation["operationId"] == "interpretTrip"
    assert set(operation["responses"]) >= {"200", "429", "502"}
    retry = schema["components"]["schemas"]["RateLimitedOut"]
    assert "retry_after_s" in retry["required"]
