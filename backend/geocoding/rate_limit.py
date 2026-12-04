"""Per-IP fixed-window rate limit for the geocoding endpoints.

Counts live in the Django cache (`core.cache`'s backend: in-process, or Redis when
REDIS_URL is set, so every instance shares them). A window is `WINDOW_S` seconds long and
allows `LIMIT` requests per client IP. Autocomplete is debounced by 250 ms, so a person
typing stays far below the limit.
"""

import time

from django.core.cache import cache
from django.http import HttpRequest

from core.errors import ApiError

LIMIT = 60
WINDOW_S = 60


def client_ip(request: HttpRequest) -> str:
    """The connecting address. X-Forwarded-For is not trusted: any client can set it."""
    return str(request.META.get("REMOTE_ADDR") or "unknown")


async def check_rate_limit(ip: str, *, scope: str = "geocode") -> None:
    """Count one request for `ip`; raise ApiError 429 once the window's limit is passed.

    LIMIT and WINDOW_S are read per call, so the E2E launcher can raise them.
    """
    limit, window_s = LIMIT, WINDOW_S
    window = int(time.time() // window_s)
    key = f"ratelimit:{scope}:{ip}:{window}"
    # add() is a no-op when the key exists, so concurrent first requests share one counter.
    await cache.aadd(key, 0, window_s + 1)
    try:
        count = await cache.aincr(key)
    except ValueError:  # expired between add and incr
        await cache.aset(key, 1, window_s + 1)
        count = 1
    if count > limit:
        raise ApiError(
            429,
            "rate_limited",
            "Too many location searches from this address. Wait a minute and try again.",
        )
