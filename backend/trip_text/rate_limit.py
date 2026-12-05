"""Per-IP fixed-window rate limit for POST /api/trip/interpret.

Separate from the geocoding limit (its own counter scope, limit and message), so typing in
place search never spends interpretations and the reverse. Each interpretation may spend a
free remote-model call (ticket 02), so the limit is far lower than autocomplete's. Counts
live in the Django cache, like `geocoding.rate_limit`; the key holds only the scope, the
address and the window, never the text.
"""

import math
import time

from django.core.cache import cache

from core.errors import ApiError

LIMIT = 10
WINDOW_S = 60
SCOPE = "trip-interpret"


def message(retry_after_s: int) -> str:
    unit = "second" if retry_after_s == 1 else "seconds"
    return f"Too many Trip interpretations from this address. Try again in {retry_after_s} {unit}."


async def check_rate_limit(ip: str) -> None:
    """Count one interpretation for `ip`; raise ApiError 429 with the retry time once the
    window's limit is passed.

    LIMIT and WINDOW_S are read per call, so the E2E launcher can raise them.
    """
    limit, window_s = LIMIT, WINDOW_S
    now = time.time()
    window = int(now // window_s)
    key = f"ratelimit:{SCOPE}:{ip}:{window}"
    # add() is a no-op when the key exists, so concurrent first requests share one counter.
    await cache.aadd(key, 0, window_s + 1)
    try:
        count = await cache.aincr(key)
    except ValueError:  # expired between add and incr
        await cache.aset(key, 1, window_s + 1)
        count = 1
    if count > limit:
        retry_after_s = max(1, math.ceil((window + 1) * window_s - now))
        raise ApiError(429, "rate_limited", message(retry_after_s), retry_after_s=retry_after_s)
