"""Groq `openai/gpt-oss-20b`, held to the extraction schema by strict JSON Schema output.

    provider = GroqProvider(settings.GROQ_API_KEY, transport=transport)  # MockTransport in tests
    extraction = await provider.extract(text, now=now)

Strict mode decodes against the schema, so a reply is either the extraction or a refusal.
The reply is still validated with `Extraction`, like every provider's.
"""

from datetime import datetime

import httpx

from core.http import ProviderHttp
from trip_text.providers.openai_chat import (
    MAX_OUTPUT_TOKENS,
    TIMEOUT_S,
    extraction_schema,
    messages,
    post_chat,
    read_reply,
)
from trip_text.schemas import Extraction, ProviderSource

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODEL = "openai/gpt-oss-20b"


class GroqProvider:
    name: ProviderSource = "groq"

    def __init__(
        self,
        api_key: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        url: str = GROQ_URL,
    ) -> None:
        self._api_key = api_key
        self._url = url
        self._http = ProviderHttp("groq", transport=transport, timeout_s=TIMEOUT_S)

    def __repr__(self) -> str:  # never the key
        return "GroqProvider()"

    def body(self, text: str, *, now: datetime) -> dict[str, object]:
        return {
            "model": GROQ_MODEL,
            "messages": messages(text, now=now),
            "temperature": 0,
            "reasoning_effort": "low",
            "max_completion_tokens": MAX_OUTPUT_TOKENS,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "trip_extraction",
                    "strict": True,
                    "schema": extraction_schema(),
                },
            },
        }

    async def extract(self, text: str, *, now: datetime) -> Extraction:
        response = await post_chat(
            self._http,
            self._url,
            headers={"Authorization": f"Bearer {self._api_key}"},
            json=self.body(text, now=now),
        )
        return read_reply(response)
