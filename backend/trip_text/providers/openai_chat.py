"""What the remote Trip interpreters share: the prompt, the strict extraction schema, and
reading an OpenAI-style chat completion back into an `Extraction`.

    body = {"model": MODEL, "messages": messages(text, now=now), ...}
    response = await post_chat(http, url, headers=headers, json=body)
    extraction = read_reply(response)

Every failure raises `RemoteError` with a fixed `outcome` ("timeout", "rate_limited",
"malformed", ...). Its message is a fixed phrase as well: never the prompt, the reply, a URL
or a key, so it is safe in any log or traceback.
"""

import asyncio
import copy
import json
import math
from datetime import datetime
from functools import cache
from typing import Any, Literal

import httpx
from pydantic import ValidationError

from core.http import ProviderHttp
from trip_text.providers.base import TripTextError
from trip_text.schemas import Extraction

TIMEOUT_S = 6.0
# The reply is 14 short keys (about 150 tokens). gpt-oss also spends tokens reasoning, even
# at low effort, and those count toward the limit.
MAX_OUTPUT_TOKENS = 1024
# The furthest relative departure read as a number ("in 19 years"). Past this, datetime math
# overflows, so a larger value is a malformed reply.
MAX_DEPARTURE_IN_MINUTES = 10_000_000

Outcome = Literal["timeout", "rate_limited", "http_error", "refused", "truncated", "malformed"]

SYSTEM_PROMPT = """\
You read a truck driver's Trip description and extract what it says. Reply with one JSON \
object and nothing else.

Rules:
- Use null for anything the text does not say. Never guess and never fill in defaults.
- origin and destination: the place text as written, for example "Woodridge, IL". Never \
coordinates, never an address you made up.
- Numbers are plain JSON numbers: "42k lb" is load_value 42000 with load_unit "lb".
- load_unit: "lb", "kg", "t" (metric tonne) or "ton" (US short ton). Null for a bare number.
- Departure: "now" is departure_in_minutes 0 and "in 2 hours" is 120. "tomorrow at 6 AM" is \
departure_day "tomorrow" with departure_time "06:00". "tonight at 8" is departure_day \
"today" with departure_time "20:00". "Dec 5 at 2:30 PM" is departure_date "YYYY-12-05" \
(the next Dec 5 after the current time) with departure_time "14:30". departure_time is \
24-hour HH:MM.
- interval_value and interval_unit: the Sampling interval (Checkpoint spacing), for example \
"every 25 mi".
- hos: "on" or "off" only when the text turns Hours of Service on or off.
- hos_driven_h: hours already driven this shift. hos_since_break_h: hours driven since the \
last break.
- units: "metric" when the text asks for metric units, "us" when it asks for US units.
"""


class RemoteError(TripTextError):
    """A remote interpreter failed. `outcome` names how, for the service's log line."""

    def __init__(self, outcome: Outcome) -> None:
        super().__init__(outcome)
        self.outcome: Outcome = outcome


def _strict(node: Any) -> Any:
    """Every object closed and every key required; titles dropped (they only cost tokens)."""
    if isinstance(node, list):
        return [_strict(item) for item in node]
    if not isinstance(node, dict):
        return node
    out = {key: _strict(value) for key, value in node.items() if key != "title"}
    if out.get("type") == "object" or "properties" in out:
        out["additionalProperties"] = False
        out["required"] = list(out.get("properties", {}))
    return out


@cache
def _extraction_schema() -> dict[str, Any]:
    schema: dict[str, Any] = _strict(Extraction.model_json_schema())
    return schema


def extraction_schema() -> dict[str, Any]:
    """`Extraction` as a strict JSON Schema: every key required, no other key allowed."""
    return copy.deepcopy(_extraction_schema())


def messages(text: str, *, now: datetime, with_schema: bool = False) -> list[dict[str, str]]:
    """The chat messages. `with_schema` adds the schema to the prompt, for a provider that
    cannot be held to it with `response_format`."""
    system = SYSTEM_PROMPT
    if with_schema:
        schema = json.dumps(extraction_schema(), separators=(",", ":"))
        system += f"\nThe JSON object must match this JSON Schema exactly:\n{schema}\n"
    user = f"Current time: {now.isoformat()}\n\nTrip description:\n{text}"
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


async def post_chat(
    http: ProviderHttp, url: str, *, log_path: str | None = None, **kwargs: Any
) -> httpx.Response:
    """POST one chat completion within the six-second budget (connect to last byte)."""
    try:
        async with asyncio.timeout(http.timeout_s):
            return await http.post(url, log_path=log_path, **kwargs)
    except (TimeoutError, httpx.TimeoutException):
        raise RemoteError("timeout") from None
    except httpx.HTTPError:
        raise RemoteError("http_error") from None


def _reject_constant(name: str) -> float:
    raise ValueError(name)  # NaN and Infinity are not JSON


def _json_object(content: str) -> Any:
    """The JSON object in `content`, allowing a Markdown fence or a sentence around it."""
    start, end = content.find("{"), content.rfind("}")
    if start < 0 or end < start:
        raise ValueError("no JSON object")
    return json.loads(content[start : end + 1], parse_constant=_reject_constant)


def _check_numbers(extraction: Extraction) -> None:
    values = (
        extraction.load_value,
        extraction.departure_in_minutes,
        extraction.interval_value,
        extraction.hos_driven_h,
        extraction.hos_since_break_h,
    )
    if any(value is not None and not math.isfinite(value) for value in values):
        raise RemoteError("malformed")
    minutes = extraction.departure_in_minutes
    if minutes is not None and abs(minutes) > MAX_DEPARTURE_IN_MINUTES:
        raise RemoteError("malformed")


def read_reply(response: httpx.Response) -> Extraction:
    """The extraction in a chat completion, or `RemoteError`."""
    if response.status_code == 429:
        raise RemoteError("rate_limited")
    if response.status_code >= 400:
        raise RemoteError("http_error")
    try:
        choice = response.json()["choices"][0]
        message = choice["message"]
    except (ValueError, KeyError, IndexError, TypeError):
        raise RemoteError("malformed") from None
    if not isinstance(message, dict):
        raise RemoteError("malformed")
    if message.get("refusal"):
        raise RemoteError("refused")
    if choice.get("finish_reason") == "length":
        raise RemoteError("truncated")
    content = message.get("content")
    if not isinstance(content, str):
        raise RemoteError("malformed")
    try:
        extraction = Extraction.model_validate(_json_object(content))
    except (ValueError, ValidationError):
        raise RemoteError("malformed") from None
    _check_numbers(extraction)
    return extraction
