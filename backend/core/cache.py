"""Shared provider-response cache with expiry (ADR-0008).

Backed by Django's cache: in-process by default, Redis when REDIS_URL is set. Values must
be JSON-compatible so any instance can read them.
"""

import hashlib
import json
from collections.abc import Awaitable, Callable
from typing import Any

from django.core.cache import cache

_MISSING = object()


def cache_key(namespace: str, *parts: Any) -> str:
    """Stable key from JSON-serialisable parts, e.g. cache_key("tomtom", origin, dest)."""
    raw = json.dumps(parts, sort_keys=True, default=str, separators=(",", ":"))
    digest = hashlib.sha256(raw.encode()).hexdigest()[:32]
    return f"{namespace}:{digest}"


async def cached(key: str, ttl_s: int, fetch: Callable[[], Awaitable[Any]]) -> tuple[Any, bool]:
    """Return (value, hit). On a miss, await `fetch()` and store its result for `ttl_s`."""
    value = await cache.aget(key, _MISSING)
    if value is not _MISSING:
        return value, True
    value = await fetch()
    await cache.aset(key, value, ttl_s)
    return value, False


async def get_many(keys: list[str]) -> dict[str, Any]:
    """The cached values among `keys`; missing or expired keys are left out."""
    if not keys:
        return {}
    found: dict[str, Any] = await cache.aget_many(keys)
    return found


async def set_many(values: dict[str, Any], ttl_s: int) -> None:
    """Store every key of `values` for `ttl_s` seconds."""
    if values:
        await cache.aset_many(values, ttl_s)


def clear() -> None:
    cache.clear()
