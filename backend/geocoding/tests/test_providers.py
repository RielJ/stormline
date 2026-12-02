"""Photon and TomTom Search providers, replaying the user's recorded responses."""

import asyncio
import json
from pathlib import Path

import httpx
import pytest

from geocoding.providers.base import GeocodeError
from geocoding.providers.fixture import FixtureGeocodeProvider
from geocoding.providers.photon import PhotonGeocodeProvider, parse_photon
from geocoding.providers.tomtom_search import TomTomSearchProvider, parse_tomtom_search

FIXTURES = Path(__file__).parent / "fixtures"


def recording(provider: str, name: str):
    return json.loads((FIXTURES / provider / f"{name}.json").read_text(encoding="utf-8"))


class Replay:
    """MockTransport handler: answers with a recording (or a status) and keeps the requests."""

    def __init__(self, provider: str, name: str = "woodridge", status: int = 200):
        self.provider = provider
        self.name = name
        self.status = status
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.status != 200:
            return httpx.Response(self.status, json={"message": "nope"})
        return httpx.Response(200, json=recording(self.provider, self.name))

    @property
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self)


# ---------------------------------------------------------------- Photon


def test_photon_recording_keeps_only_us_and_canada():
    suggestions = parse_photon(recording("photon", "woodridge"))

    assert [(s.label, s.country) for s in suggestions] == [
        ("Woodridge, IL", "US"),
        ("Woodridge, Fallsburg, NY", "US"),
        ("Woodridge, Washington, DC", "US"),
    ]
    first = suggestions[0]
    assert first.lat == pytest.approx(41.7563344)
    assert first.lon == pytest.approx(-88.045559)


def test_photon_recording_for_mexico_city_has_no_suggestions():
    assert parse_photon(recording("photon", "mexico-city")) == []


def test_photon_provider_requests_the_us_canada_box_and_parses_the_recording():
    replay = Replay("photon")
    provider = PhotonGeocodeProvider("https://photon.test/", transport=replay.transport)

    suggestions = asyncio.run(provider.suggest("woodridge", limit=2))

    assert [s.label for s in suggestions] == ["Woodridge, IL", "Woodridge, Fallsburg, NY"]
    [request] = replay.requests
    assert request.url.path == "/api"
    assert request.url.params["q"] == "woodridge"
    assert request.url.params["bbox"] == "-179.9,18.5,-52.0,83.5"
    assert request.headers["User-Agent"].startswith("weather-truck-routing/")


@pytest.mark.parametrize("status", [429, 500, 503])
def test_photon_http_errors_raise_geocode_error(status):
    provider = PhotonGeocodeProvider(
        "https://photon.test", transport=Replay("photon", status=status).transport
    )
    with pytest.raises(GeocodeError):
        asyncio.run(provider.suggest("woodridge"))


def test_photon_unreadable_body_raises_geocode_error():
    transport = httpx.MockTransport(lambda request: httpx.Response(200, text="<html>"))
    provider = PhotonGeocodeProvider("https://photon.test", transport=transport)
    with pytest.raises(GeocodeError):
        asyncio.run(provider.suggest("woodridge"))


def test_photon_connection_error_raises_geocode_error():
    def fail(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    provider = PhotonGeocodeProvider("https://photon.test", transport=httpx.MockTransport(fail))
    with pytest.raises(GeocodeError):
        asyncio.run(provider.suggest("woodridge"))


def test_fixture_provider_replays_photon_recordings_through_the_parser():
    provider = FixtureGeocodeProvider(FIXTURES / "photon", parse=parse_photon)

    first, *_ = asyncio.run(provider.suggest("Woodridge"))
    assert first.label == "Woodridge, IL"
    assert asyncio.run(provider.suggest("Mexico City")) == []


# ---------------------------------------------------------------- TomTom Search


def test_tomtom_search_recording_keeps_us_and_canada_in_order():
    suggestions = parse_tomtom_search(recording("tomtom_search", "woodridge"))

    assert [(s.label, s.country) for s in suggestions] == [
        ("Woodridge, IL", "US"),
        ("Woodridge MB", "CA"),
        ("Woodridge, NY", "US"),
        ("Woodridge, Fort Collins, CO", "US"),
        ("Woodridge, Washington, DC", "US"),
    ]
    assert suggestions[0].lat == pytest.approx(41.750181)
    assert suggestions[0].lon == pytest.approx(-88.043603)


def test_tomtom_search_provider_limits_countries_and_sends_the_key():
    replay = Replay("tomtom_search")
    provider = TomTomSearchProvider(
        "secret-key", transport=replay.transport, base_url="https://tomtom.test/search/2/search"
    )

    suggestions = asyncio.run(provider.suggest("woodridge", limit=3))

    assert len(suggestions) == 3
    [request] = replay.requests
    assert request.url.path == "/search/2/search/woodridge.json"
    assert request.url.params["countrySet"] == "US,CA"
    assert request.url.params["key"] == "secret-key"


def test_tomtom_search_without_a_key_raises_and_sends_nothing():
    replay = Replay("tomtom_search")
    provider = TomTomSearchProvider("", transport=replay.transport)

    with pytest.raises(GeocodeError):
        asyncio.run(provider.suggest("woodridge"))
    assert replay.requests == []


@pytest.mark.parametrize("status", [403, 429, 500])
def test_tomtom_search_http_errors_never_echo_the_key(status):
    provider = TomTomSearchProvider(
        "secret-key", transport=Replay("tomtom_search", status=status).transport
    )
    with pytest.raises(GeocodeError) as excinfo:
        asyncio.run(provider.suggest("woodridge"))
    assert "secret-key" not in str(excinfo.value)
