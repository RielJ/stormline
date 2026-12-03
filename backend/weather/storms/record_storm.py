"""Records the Stress scenario's storm from Open-Meteo's Historical Forecast API (HRRR).

    uv run --directory backend python -m weather.storms.record_storm

It asks for the same hourly variables and units as the live provider (mph, inch,
unixtime), so `weather.open_meteo_parse.parse_forecast` reads the bodies as they are. The
locations are the centres of every 0.25° cell within 50 miles of the recorded Woodridge ->
Denver Routes (all three), which covers the preset's Checkpoints and its Heatmap Corridor.

Output, next to this file:

- `<STORM>.request.json`: the query (dates, model, units) and the locations, in order.
- `<STORM>.json.gz`: the raw response bodies, one per location, in the same order.

The recording is a fixture: do not edit its values (decided with the user, ticket 13).
"""

import gzip
import json
import sys
import time
from pathlib import Path
from typing import Any

import httpx

from heatmap.grid import corridor_cells
from routing.tomtom_parse import parse_tomtom_routes
from weather.open_meteo_parse import HOURLY_VARIABLES, parse_forecast

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parents[1]
ROUTES = BACKEND / "routing" / "tests" / "fixtures" / "tomtom" / "woodridge-denver.json"

STORM = "storm-2019-03-bomb-cyclone"
URL = "https://historical-forecast-api.open-meteo.com/v1/forecast"
QUERY = {
    "start_date": "2019-03-12",
    "end_date": "2019-03-14",
    "hourly": ",".join(HOURLY_VARIABLES),
    "models": "gfs_hrrr",
    "wind_speed_unit": "mph",
    "precipitation_unit": "inch",
    "timeformat": "unixtime",
}
CELL_DEG = 0.25
RADIUS_MI = 50.0
BATCH = 20


def locations() -> list[tuple[float, float]]:
    """(lat, lon) cell centres, south to north then west to east."""
    routes = parse_tomtom_routes(json.loads(ROUTES.read_text(encoding="utf-8")))
    cells = corridor_cells([r.polyline for r in routes], radius_mi=RADIUS_MI, cell_deg=CELL_DEG)
    return [
        (round((row + 0.5) * CELL_DEG, 4), round((col + 0.5) * CELL_DEG, 4))
        for row, col in sorted(cells)
    ]


def fetch(batch: list[tuple[float, float]]) -> list[Any]:
    params = {
        **QUERY,
        "latitude": ",".join(str(lat) for lat, _ in batch),
        "longitude": ",".join(str(lon) for _, lon in batch),
    }
    for attempt in range(5):
        try:
            response = httpx.get(URL, params=params, timeout=180)
            response.raise_for_status()
            body = response.json()
            return body if isinstance(body, list) else [body]
        except (httpx.TimeoutException, httpx.HTTPStatusError) as exc:
            print(f"retry after {exc!r}", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    raise SystemExit("Open-Meteo did not answer")


def main() -> None:
    points = locations()
    bodies: list[Any] = []
    for i in range(0, len(points), BATCH):
        bodies.extend(fetch(points[i : i + BATCH]))
        print(f"{len(bodies)}/{len(points)}", file=sys.stderr)
        time.sleep(3)
    parse_forecast(bodies, expected_locations=len(points))  # fail before writing
    request = {
        "url": URL,
        "query": QUERY,
        "cell_deg": CELL_DEG,
        "radius_mi": RADIUS_MI,
        "routes": "routing/tests/fixtures/tomtom/woodridge-denver.json",
        "locations": [[lat, lon] for lat, lon in points],
    }
    (HERE / f"{STORM}.request.json").write_text(json.dumps(request, indent=1) + "\n")
    with gzip.open(HERE / f"{STORM}.json.gz", "wt", encoding="utf-8") as out:
        json.dump(bodies, out, separators=(",", ":"))


if __name__ == "__main__":
    main()
