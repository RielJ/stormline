"""Async HTTP for providers, with a concurrency cap per provider and structured logging.

    http = ProviderHttp("open_meteo", transport=transport)  # MockTransport in tests
    response = await http.request("POST", url, json=body)

- At most `settings.PROVIDER_CONCURRENCY[provider]` requests run at once per event loop.
- Each call logs provider, method, path (never the query string: it can hold API keys),
  status, latency and the current plan_id (see `plan_context`).
"""

import asyncio
import contextvars
import logging
import time
import weakref
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import httpx
from django.conf import settings

logger = logging.getLogger("providers")

DEFAULT_TIMEOUT_S = 10.0
DEFAULT_CONCURRENCY = 4

current_plan_id: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "current_plan_id", default=None
)

# Semaphores are bound to an event loop, so keep one set per loop.
_semaphores: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, dict[str, asyncio.Semaphore]]"
_semaphores = weakref.WeakKeyDictionary()


@contextmanager
def plan_context(plan_id: str) -> Iterator[None]:
    token = current_plan_id.set(plan_id)
    try:
        yield
    finally:
        current_plan_id.reset(token)


def _semaphore(provider: str) -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    per_loop = _semaphores.setdefault(loop, {})
    if provider not in per_loop:
        limits: dict[str, int] = getattr(settings, "PROVIDER_CONCURRENCY", {})
        per_loop[provider] = asyncio.Semaphore(limits.get(provider, DEFAULT_CONCURRENCY))
    return per_loop[provider]


def log_provider_call(
    provider: str, *, status: int | str, latency_ms: float, cache_hit: bool, detail: str = ""
) -> None:
    plan_id = current_plan_id.get()
    logger.info(
        "provider=%s status=%s latency_ms=%.0f cache_hit=%s plan_id=%s %s",
        provider,
        status,
        latency_ms,
        cache_hit,
        plan_id,
        detail,
        # The same fields as record attributes, for structured handlers and tests.
        extra={
            "provider": provider,
            "status": status,
            "latency_ms": latency_ms,
            "cache_hit": cache_hit,
            "plan_id": plan_id,
        },
    )


class ProviderHttp:
    def __init__(
        self,
        provider: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout_s: float = DEFAULT_TIMEOUT_S,
    ) -> None:
        self.provider = provider
        self.transport = transport
        self.timeout_s = timeout_s

    async def request(
        self,
        method: str,
        url: str,
        *,
        log_detail: str = "",
        log_path: str | None = None,
        **kwargs: Any,
    ) -> httpx.Response:
        """One HTTP call. `log_detail` is appended to the log line (never put secrets in it).

        `log_path` replaces the URL path in the log line, for a path that holds an account
        ID or another value that must stay out of the logs.
        """
        async with _semaphore(self.provider):
            started = time.perf_counter()
            status: int | str = "error"
            try:
                async with httpx.AsyncClient(
                    transport=self.transport, timeout=self.timeout_s
                ) as client:
                    response = await client.request(method, url, **kwargs)
                status = response.status_code
                return response
            finally:
                log_provider_call(
                    self.provider,
                    status=status,
                    latency_ms=(time.perf_counter() - started) * 1000,
                    cache_hit=False,
                    detail=f"{method} {log_path or httpx.URL(url).path} {log_detail}".rstrip(),
                )

    async def get(self, url: str, **kwargs: Any) -> httpx.Response:
        return await self.request("GET", url, **kwargs)

    async def post(self, url: str, **kwargs: Any) -> httpx.Response:
        return await self.request("POST", url, **kwargs)
