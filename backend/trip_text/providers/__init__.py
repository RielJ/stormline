"""The interpretation providers, in the order the service asks them.

1. Groq `openai/gpt-oss-20b`, when GROQ_API_KEY is set.
2. Cloudflare Workers AI `@cf/openai/gpt-oss-20b`, when CLOUDFLARE_ACCOUNT_ID and
   CLOUDFLARE_AI_TOKEN are both set.
3. The deterministic rules: always there, never call out, never fail.

Settings are read on every call, so a test can set or clear the keys.
"""

import httpx
from django.conf import settings

from trip_text.providers.base import TripTextError, TripTextProvider
from trip_text.providers.groq import GroqProvider
from trip_text.providers.rules import RuleProvider
from trip_text.providers.workers_ai import WorkersAiProvider


def trip_text_providers(
    *, transport: httpx.AsyncBaseTransport | None = None
) -> list[TripTextProvider]:
    """The providers with credentials, then the rules. `transport` is for tests."""
    providers: list[TripTextProvider] = []
    if settings.GROQ_API_KEY:
        providers.append(GroqProvider(settings.GROQ_API_KEY, transport=transport))
    if settings.CLOUDFLARE_ACCOUNT_ID and settings.CLOUDFLARE_AI_TOKEN:
        providers.append(
            WorkersAiProvider(
                settings.CLOUDFLARE_ACCOUNT_ID, settings.CLOUDFLARE_AI_TOKEN, transport=transport
            )
        )
    providers.append(RuleProvider())
    return providers


__all__ = [
    "GroqProvider",
    "RuleProvider",
    "TripTextError",
    "TripTextProvider",
    "WorkersAiProvider",
    "trip_text_providers",
]
