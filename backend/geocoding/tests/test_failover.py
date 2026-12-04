"""FailoverGeocodeProvider: Photon first, TomTom Search when Photon is slow, errors or 429s."""

import asyncio

import pytest

from geocoding.providers.base import GeocodeError
from geocoding.schemas import Suggestion
from geocoding.service import PRIMARY_TIMEOUT_S, REVERSE_TIMEOUT_S, FailoverGeocodeProvider

PHOTON_HIT = [Suggestion(label="Woodridge, IL", lat=41.75, lon=-88.05, country="US")]
TOMTOM_HIT = [Suggestion(label="Woodridge MB", lat=49.28, lon=-96.15, country="CA")]


class FakeProvider:
    def __init__(
        self,
        name: str,
        result: list[Suggestion] | None = None,
        *,
        error: str | None = None,
        delay_s: float = 0.0,
    ):
        self.name = name
        self.result = result or []
        self.error = error
        self.delay_s = delay_s
        self.calls: list[str] = []
        self.finished = 0

    async def suggest(self, q: str, limit: int = 5) -> list[Suggestion]:
        self.calls.append(q)
        if self.delay_s:
            await asyncio.sleep(self.delay_s)
        if self.error:
            raise GeocodeError(self.error)
        self.finished += 1
        return self.result[:limit]

    async def reverse(self, lat: float, lon: float) -> Suggestion | None:
        self.calls.append(f"{lat},{lon}")
        if self.delay_s:
            await asyncio.sleep(self.delay_s)
        if self.error:
            raise GeocodeError(self.error)
        return self.result[0] if self.result else None


def run(provider: FailoverGeocodeProvider, q: str = "woodridge"):
    return asyncio.run(provider.suggest(q))


def test_photon_gets_one_and_a_half_seconds_by_default():
    assert PRIMARY_TIMEOUT_S == 1.5
    failover = FailoverGeocodeProvider(FakeProvider("photon"), FakeProvider("tomtom_search"))
    assert failover.primary_timeout_s == 1.5


def test_photon_answers_and_tomtom_is_not_called():
    photon = FakeProvider("photon", PHOTON_HIT)
    tomtom = FakeProvider("tomtom_search", TOMTOM_HIT)

    assert run(FailoverGeocodeProvider(photon, tomtom)) == PHOTON_HIT
    assert tomtom.calls == []


def test_photon_with_no_results_is_an_answer_not_a_failure():
    tomtom = FakeProvider("tomtom_search", TOMTOM_HIT)

    assert run(FailoverGeocodeProvider(FakeProvider("photon", []), tomtom)) == []
    assert tomtom.calls == []


@pytest.mark.parametrize("error", ["Photon rate-limited the request.", "Photon answered HTTP 500."])
def test_photon_error_or_429_fails_over_to_tomtom(error):
    photon = FakeProvider("photon", error=error)
    tomtom = FakeProvider("tomtom_search", TOMTOM_HIT)

    assert run(FailoverGeocodeProvider(photon, tomtom)) == TOMTOM_HIT
    assert photon.calls == tomtom.calls == ["woodridge"]


def test_slow_photon_fails_over_and_is_cancelled():
    photon = FakeProvider("photon", PHOTON_HIT, delay_s=0.5)
    tomtom = FakeProvider("tomtom_search", TOMTOM_HIT)

    result = run(FailoverGeocodeProvider(photon, tomtom, primary_timeout_s=0.05))

    assert result == TOMTOM_HIT
    assert photon.finished == 0


def test_photon_just_inside_the_limit_still_answers():
    photon = FakeProvider("photon", PHOTON_HIT, delay_s=0.01)
    tomtom = FakeProvider("tomtom_search", TOMTOM_HIT)

    assert run(FailoverGeocodeProvider(photon, tomtom, primary_timeout_s=0.5)) == PHOTON_HIT
    assert tomtom.calls == []


def test_both_failing_raises_geocode_error():
    failover = FailoverGeocodeProvider(
        FakeProvider("photon", error="Photon answered HTTP 503."),
        FakeProvider("tomtom_search", error="TomTom Search rate-limited the request."),
    )
    with pytest.raises(GeocodeError, match="both failed"):
        run(failover)


def test_a_map_click_waits_three_seconds_for_photon():
    # Photon's reverse answers in about 1.2 to 1.5 s, so the typeahead cutoff would spend a
    # TomTom call on every fourth click. A click is a one-off and can wait for the free provider.
    assert REVERSE_TIMEOUT_S == 3.0
    photon = FakeProvider("photon", PHOTON_HIT, delay_s=0.2)
    tomtom = FakeProvider("tomtom_search", TOMTOM_HIT)
    failover = FailoverGeocodeProvider(photon, tomtom, primary_timeout_s=0.1, reverse_timeout_s=0.5)

    assert asyncio.run(failover.reverse(41.75, -88.05)) == PHOTON_HIT[0]
    assert tomtom.calls == []


def test_a_map_click_fails_over_when_photon_passes_the_reverse_cutoff():
    photon = FakeProvider("photon", PHOTON_HIT, delay_s=0.5)
    tomtom = FakeProvider("tomtom_search", TOMTOM_HIT)
    failover = FailoverGeocodeProvider(photon, tomtom, primary_timeout_s=0.1, reverse_timeout_s=0.2)

    assert asyncio.run(failover.reverse(41.75, -88.05)) == TOMTOM_HIT[0]
