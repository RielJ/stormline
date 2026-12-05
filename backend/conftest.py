"""Shared pytest fixtures for every backend test."""

from collections.abc import Iterator

import pytest
from pytest_django.fixtures import Settings

# The credentials that switch on a live AI provider in `trip_text_providers()`.
AI_KEYS = ("GROQ_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_TOKEN")


@pytest.fixture(autouse=True)
def no_live_ai_providers(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Blank the AI keys so no test reaches Groq or Workers AI from a dev shell.

    `config/settings.py` reads the keys from the environment once, at import, so a
    shell that exports them would hand them to every test. The settings are the
    source `trip_text_providers()` reads; the environment is blanked too so a
    subprocess a test starts cannot pick the keys up either.

    A test that wants a remote provider sets the keys on the same `settings`
    fixture, which runs after this one, with a mock transport.
    """
    for name in AI_KEYS:
        setattr(settings, name, "")
        monkeypatch.delenv(name, raising=False)
    yield
