"""Open-Meteo replayed through httpx.MockTransport (no test calls Open-Meteo).

`Replay` answers each POST from the recording in
weather/tests/fixtures/open_meteo/woodridge-denver.json: every requested location gets the
recorded location nearest to it, cut to the requested hours, the way Open-Meteo would.
"""

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from weather.providers.open_meteo import OpenMeteoWeatherProvider

FIXTURES = Path(__file__).parent / "fixtures" / "open_meteo"
RECORDING = json.loads((FIXTURES / "woodridge-denver.json").read_text(encoding="utf-8"))
RECORDED_REQUEST = json.loads((FIXTURES / "woodridge-denver.request.json").read_text("utf-8"))
RECORDED_CELLS = list(zip(RECORDED_REQUEST["latitude"], RECORDED_REQUEST["longitude"], strict=True))
START = datetime(2026, 12, 3, 13, tzinfo=UTC)
END = datetime(2026, 12, 4, 18, tzinfo=UTC)
WINDOW_HOURS = 30
BASE_URL = "https://open-meteo.example.test"


def _unix(iso_hour: str) -> int:
    return int(datetime.fromisoformat(iso_hour).replace(tzinfo=UTC).timestamp())


def recorded_answer(body: dict[str, Any]) -> Any:
    """What Open-Meteo would answer, built from the recording."""
    first, last = _unix(body["start_hour"][0]), _unix(body["end_hour"][0])
    out = []
    for lat, lon in zip(body["latitude"], body["longitude"], strict=True):
        i = min(
            range(len(RECORDED_CELLS)),
            key=lambda k: max(abs(RECORDED_CELLS[k][0] - lat), abs(RECORDED_CELLS[k][1] - lon)),
        )
        item = json.loads(json.dumps(RECORDING[i]))
        hourly = item["hourly"]
        keep = [j for j, t in enumerate(hourly["time"]) if first <= t <= last]
        item["hourly"] = {name: [values[j] for j in keep] for name, values in hourly.items()}
        item["latitude"], item["longitude"] = lat, lon
        out.append(item)
    return out[0] if len(out) == 1 else out


class Replay:
    """MockTransport handler: keeps every request; answers from the recording unless the
    next scripted status says otherwise."""

    def __init__(self, statuses: list[int] | None = None) -> None:
        self.requests: list[httpx.Request] = []
        self.statuses = list(statuses or [])

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.statuses:
            status = self.statuses.pop(0)
            if status != 200:
                return httpx.Response(status, json={"error": True, "reason": f"scripted {status}"})
        return httpx.Response(200, json=recorded_answer(json.loads(request.content)))

    @property
    def bodies(self) -> list[dict[str, Any]]:
        return [json.loads(r.content) for r in self.requests]

    def provider(self, **kwargs: Any) -> OpenMeteoWeatherProvider:
        return OpenMeteoWeatherProvider(BASE_URL, transport=httpx.MockTransport(self), **kwargs)


class Sleeps:
    def __init__(self) -> None:
        self.delays: list[float] = []

    async def __call__(self, delay: float) -> None:
        self.delays.append(delay)
