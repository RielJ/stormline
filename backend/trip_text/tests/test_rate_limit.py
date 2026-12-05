"""The interpretation rate limit: per IP, its own counter, and a 429 that says when to retry."""

from pathlib import Path

import time_machine

from core.testing import use_providers
from geocoding import rate_limit as geocode_rate_limit
from geocoding.providers.fixture import FixtureGeocodeProvider
from trip_text import rate_limit
from trip_text.tests.test_api import body, post

GEOCODE = Path(__file__).parent / "fixtures" / "geocode"
WINDOW_START = "2026-12-03T12:00:05Z"  # 55 s left in the minute


def suggest(client, ip: str):
    return client.get("/api/geocode/suggest", {"q": "woodridge"}, REMOTE_ADDR=ip)


def test_interpretations_are_limited_per_ip_with_a_retry_time(client):
    with (
        use_providers(geocode=FixtureGeocodeProvider(GEOCODE)),
        time_machine.travel(WINDOW_START, tick=False),
    ):
        for _ in range(rate_limit.LIMIT):
            assert post(client, body(), ip="198.51.100.10").status_code == 200
        limited = post(client, body(), ip="198.51.100.10")
        other_ip = post(client, body(), ip="198.51.100.11")

    assert limited.status_code == 429
    assert limited["Retry-After"] == "55"
    assert limited.json() == {
        "code": "rate_limited",
        "message": "Too many Trip interpretations from this address. Try again in 55 seconds.",
        "field": None,
        "retry_after_s": 55,
    }
    assert other_ip.status_code == 200


def test_the_limit_resets_in_the_next_window(client):
    with (
        use_providers(geocode=FixtureGeocodeProvider(GEOCODE)),
        time_machine.travel(WINDOW_START, tick=False) as traveller,
    ):
        for _ in range(rate_limit.LIMIT + 1):
            post(client, body(), ip="198.51.100.12")
        traveller.shift(60)
        assert post(client, body(), ip="198.51.100.12").status_code == 200


def test_interpretations_do_not_spend_the_autocomplete_counter(client, monkeypatch):
    monkeypatch.setattr(rate_limit, "LIMIT", 2)
    monkeypatch.setattr(geocode_rate_limit, "LIMIT", 2)
    ip = "198.51.100.13"
    with (
        use_providers(geocode=FixtureGeocodeProvider(GEOCODE)),
        time_machine.travel(WINDOW_START, tick=False),
    ):
        interpret_codes = [post(client, body(), ip=ip).status_code for _ in range(3)]
        suggest_codes = [suggest(client, ip).status_code for _ in range(3)]
        after = post(client, body(), ip=ip)

    assert interpret_codes == [200, 200, 429]
    assert suggest_codes == [200, 200, 429]
    assert after.status_code == 429
    assert "Trip interpretations" in after.json()["message"]


def test_autocomplete_429s_keep_their_own_message(client, monkeypatch):
    monkeypatch.setattr(geocode_rate_limit, "LIMIT", 0)
    with use_providers(geocode=FixtureGeocodeProvider(GEOCODE)):
        limited = suggest(client, "198.51.100.14")

    assert limited.status_code == 429
    assert "location searches" in limited.json()["message"]
    assert "retry_after_s" not in limited.json()


def test_the_limit_is_read_per_call(client, monkeypatch):
    # The E2E launcher (e2e/serve.py) raises LIMIT after import.
    monkeypatch.setattr(rate_limit, "LIMIT", 1)
    with (
        use_providers(geocode=FixtureGeocodeProvider(GEOCODE)),
        time_machine.travel(WINDOW_START, tick=False),
    ):
        codes = [post(client, body(), ip="198.51.100.15").status_code for _ in range(2)]

    assert codes == [200, 429]


def test_the_retry_header_is_readable_cross_origin(settings):
    assert "Retry-After" in settings.CORS_EXPOSE_HEADERS
