"""Cloudflare Workers AI `@cf/openai/gpt-oss-20b`, through its OpenAI-compatible endpoint.

    provider = WorkersAiProvider(account_id, token, transport=transport)  # MockTransport in tests
    extraction = await provider.extract(text, now=now)

Workers AI does not hold gpt-oss to a JSON Schema, so the schema goes in the prompt and the
reply is validated with `Extraction`: anything else is malformed and the service moves on.
The account ID is part of the URL, so the request log shows a redacted path instead.
"""

from datetime import datetime

import httpx

from core.http import ProviderHttp
from trip_text.providers.openai_chat import (
    MAX_OUTPUT_TOKENS,
    TIMEOUT_S,
    messages,
    post_chat,
    read_reply,
)
from trip_text.schemas import Extraction, ProviderSource

WORKERS_AI_BASE_URL = "https://api.cloudflare.com/client/v4/accounts"
WORKERS_AI_MODEL = "@cf/openai/gpt-oss-20b"
CHAT_PATH = "/ai/v1/chat/completions"
LOG_PATH = f"/client/v4/accounts/<redacted>{CHAT_PATH}"


class WorkersAiProvider:
    name: ProviderSource = "workers_ai"

    def __init__(
        self,
        account_id: str,
        token: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        base_url: str = WORKERS_AI_BASE_URL,
    ) -> None:
        self._url = f"{base_url.rstrip('/')}/{account_id}{CHAT_PATH}"
        self._token = token
        self._http = ProviderHttp("workers_ai", transport=transport, timeout_s=TIMEOUT_S)

    def __repr__(self) -> str:  # never the account ID or the token
        return "WorkersAiProvider()"

    def body(self, text: str, *, now: datetime) -> dict[str, object]:
        return {
            "model": WORKERS_AI_MODEL,
            "messages": messages(text, now=now, with_schema=True),
            "temperature": 0,
            "reasoning_effort": "low",
            "max_tokens": MAX_OUTPUT_TOKENS,
            # Fail at once rather than queue for capacity: the rules are a faster answer.
            "options": {"rejectIfBusy": True},
        }

    async def extract(self, text: str, *, now: datetime) -> Extraction:
        response = await post_chat(
            self._http,
            self._url,
            log_path=LOG_PATH,
            headers={"Authorization": f"Bearer {self._token}"},
            json=self.body(text, now=now),
        )
        return read_reply(response)
