"""The deterministic rule provider: always available, never calls out, the last fallback."""

from datetime import datetime

from trip_text import rules
from trip_text.schemas import Extraction, ProviderSource


class RuleProvider:
    name: ProviderSource = "rules"

    async def extract(self, text: str, *, now: datetime) -> Extraction:
        return rules.extract(text, now=now)
