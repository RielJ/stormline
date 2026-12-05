"""TripTextProvider interface: the seam remote models plug into (ticket 02).

A provider reads the Trip description and returns an `Extraction`: place text, numbers and
enums only. It never geocodes, validates or sees the user's settings. The service asks
each provider in order and moves on when one raises.
"""

from datetime import datetime
from typing import Protocol

from trip_text.schemas import Extraction, ProviderSource


class TripTextError(Exception):
    """The provider failed, timed out, rate-limited or replied out of schema.

    Its message is logged, so it must never hold the prompt, the reply or a key.
    """


class TripTextProvider(Protocol):
    name: ProviderSource

    async def extract(self, text: str, *, now: datetime) -> Extraction:
        """Read `text`. `now` (the user's clock) dates wording such as "Dec 5"."""
        ...
