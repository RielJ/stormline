"""Groq and Workers AI interpreters, replaying recorded-shape replies through MockTransport.

No test reaches the network: every remote call goes through an injected transport.
"""

import asyncio
import json
import logging
from collections.abc import Callable
from datetime import datetime
from functools import partial
from pathlib import Path
from typing import Any

import httpx
import pytest
import time_machine

from config.api import api
from core.testing import RECORDED_NOW, use_providers
from geocoding.providers.fixture import FixtureGeocodeProvider
from trip_text import service
from trip_text.providers import (
    GroqProvider,
    RuleProvider,
    WorkersAiProvider,
    trip_text_providers,
)
from trip_text.providers.openai_chat import RemoteError, extraction_schema, read_reply
from trip_text.schemas import Extraction, InterpretRequest, InterpretResponse
from trip_text.service import interpret_trip

FIXTURES = Path(__file__).parent / "fixtures"
GEOCODE = FIXTURES / "geocode"
TEXT = "Haul 42,000 lb from Woodridge, IL to Denver, CO tomorrow at 6 AM"
USER_NOW = "2026-12-03T06:00:00-06:00"
ADVANCED = {"interval_mi": 25, "hos": True, "hos_driven_h": 0, "hos_since_break_h": 0}

# Fake credentials. Every test checks they never leave the request headers.
GROQ_KEY = "gsk_test_groq_key_do_not_log_0001"
ACCOUNT_ID = "acct0000test0000do0000not0000log"
CF_TOKEN = "cf_test_token_do_not_log_0002"
SECRETS = (GROQ_KEY, ACCOUNT_ID, CF_TOKEN)

Handler = Callable[[httpx.Request], httpx.Response]


def recording(provider: str, name: str) -> Any:
    return json.loads((FIXTURES / provider / f"{name}.json").read_text(encoding="utf-8"))


def reply(provider: str, name: str, status: int = 200) -> Handler:
    return lambda request: httpx.Response(status, json=recording(provider, name))


def raises(exc: type[Exception]) -> Handler:
    def handler(request: httpx.Request) -> httpx.Response:
        raise exc("simulated", request=request)  # type: ignore[call-arg]

    return handler


class Remote:
    """One MockTransport for both hosts: answers each with its handler, keeps the requests."""

    def __init__(self, *, groq: Handler | None = None, workers_ai: Handler | None = None):
        self.handlers = {"api.groq.com": groq, "api.cloudflare.com": workers_ai}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        handler = self.handlers[request.url.host]
        assert handler is not None, f"unexpected call to {request.url.host}"
        return handler(request)

    @property
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self)

    def bodies(self, host: str) -> list[dict[str, Any]]:
        return [json.loads(r.content) for r in self.requests if r.url.host == host]


def providers(remote: Remote) -> list[Any]:
    return [
        GroqProvider(GROQ_KEY, transport=remote.transport),
        WorkersAiProvider(ACCOUNT_ID, CF_TOKEN, transport=remote.transport),
        RuleProvider(),
    ]


def request(text: str = TEXT) -> InterpretRequest:
    return InterpretRequest.model_validate(
        {"text": text, "now": USER_NOW, "units": "us", "advanced": ADVANCED}
    )


def interpret(provider_list: list[Any], text: str = TEXT) -> InterpretResponse:
    with use_providers(geocode=FixtureGeocodeProvider(GEOCODE)):
        return asyncio.run(
            interpret_trip(
                request(text), request_id="req-2", providers=provider_list, now=RECORDED_NOW
            )
        )


def outcomes(caplog: pytest.LogCaptureFixture) -> list[tuple[str, str]]:
    return [
        (r.provider, r.outcome)  # type: ignore[attr-defined]
        for r in caplog.records
        if r.name == "trip_text" and r.outcome != "interpreted"  # type: ignore[attr-defined]
    ]


def assert_no_secrets(caplog: pytest.LogCaptureFixture) -> None:
    logged = "\n".join(f"{r.getMessage()} {r.__dict__}" for r in caplog.records)
    for secret in SECRETS:
        assert secret not in logged


# ---------------------------------------------------------------- the strict schema


def test_the_schema_requires_every_key_and_allows_no_other():
    schema = extraction_schema()

    assert schema["type"] == "object"
    assert schema["additionalProperties"] is False
    assert schema["required"] == list(Extraction.model_fields)
    assert set(schema["properties"]) == set(Extraction.model_fields)
    assert "title" not in json.dumps(schema)
    # Strings, numbers and enums only, each nullable: never an object such as coordinates.
    for name, prop in schema["properties"].items():
        types = {option.get("type") for option in prop["anyOf"]}
        assert "null" in types, name
        assert types - {"null"} <= {"string", "number"}, name


# ---------------------------------------------------------------- Groq


def test_a_valid_groq_reply_is_the_proposal(caplog):
    remote = Remote(groq=reply("groq", "woodridge-denver"))

    with caplog.at_level(logging.INFO):
        response = interpret(providers(remote))

    assert response.source == "groq"
    proposal = response.proposal
    assert proposal.origin is not None and proposal.origin.label == "Woodridge, IL"
    assert proposal.destination is not None and proposal.destination.label == "Denver, CO"
    assert proposal.departure_local == "2026-12-04T06:00"
    assert proposal.load_lb == 42000
    assert response.missing == []
    assert response.invalid == []
    assert outcomes(caplog) == [("groq", "ok")]
    assert_no_secrets(caplog)


def test_groq_is_asked_for_strict_json_at_temperature_zero_and_low_reasoning():
    remote = Remote(groq=reply("groq", "woodridge-denver"))

    interpret(providers(remote))

    [sent] = remote.requests
    assert str(sent.url) == "https://api.groq.com/openai/v1/chat/completions"
    assert sent.headers["Authorization"] == f"Bearer {GROQ_KEY}"
    [body] = remote.bodies("api.groq.com")
    assert body["model"] == "openai/gpt-oss-20b"
    assert body["temperature"] == 0
    assert body["reasoning_effort"] == "low"
    assert 0 < body["max_completion_tokens"] <= 1024
    response_format = body["response_format"]
    assert response_format["type"] == "json_schema"
    assert response_format["json_schema"]["strict"] is True
    assert response_format["json_schema"]["schema"] == extraction_schema()
    # The user's clock, for relative wording, and the text itself.
    assert USER_NOW in body["messages"][-1]["content"]
    assert TEXT in body["messages"][-1]["content"]


def test_a_strict_schema_refusal_falls_through(caplog):
    remote = Remote(
        groq=reply("groq", "refusal"), workers_ai=reply("workers_ai", "woodridge-denver")
    )

    with caplog.at_level(logging.INFO):
        response = interpret(providers(remote))

    assert response.source == "workers_ai"
    assert outcomes(caplog) == [("groq", "error:refused"), ("workers_ai", "ok")]


def test_a_groq_timeout_falls_through_to_workers_ai(caplog):
    remote = Remote(
        groq=raises(httpx.ReadTimeout), workers_ai=reply("workers_ai", "woodridge-denver")
    )

    with caplog.at_level(logging.INFO):
        response = interpret(providers(remote))

    assert response.source == "workers_ai"
    assert response.proposal.load_lb == 42000
    assert outcomes(caplog) == [("groq", "error:timeout"), ("workers_ai", "ok")]


def test_a_groq_429_falls_through_to_workers_ai(caplog):
    remote = Remote(
        groq=reply("groq", "rate-limited", status=429),
        workers_ai=reply("workers_ai", "woodridge-denver"),
    )

    with caplog.at_level(logging.INFO):
        response = interpret(providers(remote))

    assert response.source == "workers_ai"
    assert outcomes(caplog) == [("groq", "error:rate_limited"), ("workers_ai", "ok")]


def test_a_truncated_reply_falls_through(caplog):
    remote = Remote(groq=reply("groq", "truncated"), workers_ai=reply("workers_ai", "busy", 429))

    with caplog.at_level(logging.INFO):
        response = interpret(providers(remote))

    assert response.source == "rules"
    assert outcomes(caplog) == [
        ("groq", "error:truncated"),
        ("workers_ai", "error:rate_limited"),
        ("rules", "ok"),
    ]


# ---------------------------------------------------------------- Workers AI


def test_workers_ai_calls_the_openai_compatible_endpoint_with_the_schema_in_the_prompt():
    remote = Remote(workers_ai=reply("workers_ai", "woodridge-denver"))
    provider = WorkersAiProvider(ACCOUNT_ID, CF_TOKEN, transport=remote.transport)

    response = interpret([provider, RuleProvider()])

    assert response.source == "workers_ai"
    [sent] = remote.requests
    assert str(sent.url) == (
        f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1/chat/completions"
    )
    assert sent.headers["Authorization"] == f"Bearer {CF_TOKEN}"
    [body] = remote.bodies("api.cloudflare.com")
    assert body["model"] == "@cf/openai/gpt-oss-20b"
    assert body["temperature"] == 0
    assert body["reasoning_effort"] == "low"
    assert 0 < body["max_tokens"] <= 1024
    assert json.dumps(extraction_schema(), separators=(",", ":")) in body["messages"][0]["content"]


@pytest.mark.parametrize("name", ["malformed-extra-keys", "malformed-prose"])
def test_malformed_workers_ai_output_falls_through_to_the_rules(caplog, name):
    remote = Remote(workers_ai=reply("workers_ai", name))
    provider = WorkersAiProvider(ACCOUNT_ID, CF_TOKEN, transport=remote.transport)

    with caplog.at_level(logging.INFO):
        response = interpret([provider, RuleProvider()])

    assert response.source == "rules"
    assert outcomes(caplog) == [("workers_ai", "error:malformed"), ("rules", "ok")]


@pytest.mark.parametrize(
    "content",
    [
        '{"load_value": NaN}',
        "not json at all",
        json.dumps({**dict.fromkeys(Extraction.model_fields), "departure_in_minutes": 1e12}),
        json.dumps({**dict.fromkeys(Extraction.model_fields), "load_unit": "stone"}),
        json.dumps({**dict.fromkeys(Extraction.model_fields), "origin": {"lat": 41.7}}),
    ],
)
def test_replies_outside_the_schema_are_malformed(content):
    completion = {"choices": [{"message": {"content": content}, "finish_reason": "stop"}]}

    with pytest.raises(RemoteError) as caught:
        read_reply(httpx.Response(200, json=completion))

    assert caught.value.outcome == "malformed"


def test_the_workers_ai_request_log_hides_the_account_id_and_token(caplog):
    remote = Remote(workers_ai=reply("workers_ai", "woodridge-denver"))
    provider = WorkersAiProvider(ACCOUNT_ID, CF_TOKEN, transport=remote.transport)

    with caplog.at_level(logging.INFO):
        interpret([provider, RuleProvider()])

    [call] = [r for r in caplog.records if r.name == "providers"]
    assert call.provider == "workers_ai"
    assert "/client/v4/accounts/<redacted>/ai/v1/chat/completions" in call.getMessage()
    assert_no_secrets(caplog)


# ---------------------------------------------------------------- credentials


def test_without_credentials_only_the_rules_run(settings):
    settings.GROQ_API_KEY = ""
    settings.CLOUDFLARE_ACCOUNT_ID = ""
    settings.CLOUDFLARE_AI_TOKEN = ""

    assert [p.name for p in trip_text_providers()] == ["rules"]


def test_workers_ai_needs_both_the_account_and_the_token(settings):
    settings.GROQ_API_KEY = ""
    settings.CLOUDFLARE_ACCOUNT_ID = ACCOUNT_ID
    settings.CLOUDFLARE_AI_TOKEN = ""

    assert [p.name for p in trip_text_providers()] == ["rules"]


def test_providers_with_credentials_come_first_in_order(settings):
    settings.GROQ_API_KEY = GROQ_KEY
    settings.CLOUDFLARE_ACCOUNT_ID = ACCOUNT_ID
    settings.CLOUDFLARE_AI_TOKEN = CF_TOKEN

    found = trip_text_providers()

    assert [p.name for p in found] == ["groq", "workers_ai", "rules"]
    for secret in SECRETS:
        assert secret not in repr(found)


def test_only_workers_ai_configured_skips_groq(settings):
    settings.GROQ_API_KEY = ""
    settings.CLOUDFLARE_ACCOUNT_ID = ACCOUNT_ID
    settings.CLOUDFLARE_AI_TOKEN = CF_TOKEN

    assert [p.name for p in trip_text_providers()] == ["workers_ai", "rules"]


# ---------------------------------------------------------------- total remote failure


def test_total_remote_failure_returns_the_deterministic_proposal(caplog):
    remote = Remote(
        groq=reply("groq", "rate-limited", status=429),
        workers_ai=raises(httpx.ConnectError),
    )

    with caplog.at_level(logging.INFO):
        response = interpret(providers(remote))
    rules_only = interpret([RuleProvider()])

    assert response.source == "rules"
    assert response.model_dump(exclude={"request_id"}) == rules_only.model_dump(
        exclude={"request_id"}
    )
    assert outcomes(caplog) == [
        ("groq", "error:rate_limited"),
        ("workers_ai", "error:http_error"),
        ("rules", "ok"),
    ]
    assert_no_secrets(caplog)


# ---------------------------------------------------------------- the endpoint


@pytest.mark.parametrize(
    ("remote", "source"),
    [
        (Remote(groq=reply("groq", "woodridge-denver")), "groq"),
        (
            Remote(
                groq=raises(httpx.ReadTimeout), workers_ai=reply("workers_ai", "woodridge-denver")
            ),
            "workers_ai",
        ),
        (
            Remote(groq=reply("groq", "refusal"), workers_ai=reply("workers_ai", "busy", 503)),
            "rules",
        ),
    ],
    ids=["groq", "workers_ai", "rules"],
)
def test_the_endpoint_answers_the_same_shape_on_every_provider_path(
    client, settings, monkeypatch, caplog, remote, source
):
    settings.GROQ_API_KEY = GROQ_KEY
    settings.CLOUDFLARE_ACCOUNT_ID = ACCOUNT_ID
    settings.CLOUDFLARE_AI_TOKEN = CF_TOKEN
    monkeypatch.setattr(
        service, "trip_text_providers", partial(trip_text_providers, transport=remote.transport)
    )
    payload = {"text": TEXT, "now": USER_NOW, "units": "us", "advanced": ADVANCED}

    with (
        caplog.at_level(logging.INFO),
        use_providers(geocode=FixtureGeocodeProvider(GEOCODE)),
        time_machine.travel(RECORDED_NOW, tick=False),
    ):
        response = client.post(
            "/api/trip/interpret",
            payload,
            content_type="application/json",
            REMOTE_ADDR=f"203.0.113.{40 + len(source)}",
        )

    assert response.status_code == 200, response.content
    data = InterpretResponse.model_validate(response.json())
    assert data.source == source
    assert data.proposal.origin is not None and data.proposal.origin.label == "Woodridge, IL"
    assert data.proposal.departure_local == "2026-12-04T06:00"
    for secret in SECRETS:
        assert secret not in response.content.decode()
    assert_no_secrets(caplog)


# ---------------------------------------------------------------- secrets


def test_no_secret_reaches_the_fixtures_or_the_api_schema():
    for path in FIXTURES.rglob("*.json"):
        content = path.read_text(encoding="utf-8")
        assert "Bearer" not in content, path
        assert "gsk_" not in content, path
    schema = json.dumps(api.get_openapi_schema())
    for name in ("GROQ_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_TOKEN"):
        assert name not in schema


def test_remote_errors_carry_only_a_fixed_outcome():
    remote = Remote(groq=reply("groq", "rate-limited", status=429))
    provider = GroqProvider(GROQ_KEY, transport=remote.transport)

    with pytest.raises(RemoteError) as caught:
        asyncio.run(provider.extract(TEXT, now=datetime.fromisoformat(USER_NOW)))

    assert str(caught.value) == "rate_limited"
    assert caught.value.__cause__ is None
