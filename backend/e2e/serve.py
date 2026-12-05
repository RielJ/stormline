"""The backend for Playwright: Django's dev server on fixture providers, at the recorded time.

    uv run --directory backend python -m e2e.serve [port]

The recorded routing (departAt 2026-12-03T14:00Z) and weather (2026-12-02..06) are dated,
and validation rejects departures in the past or more than 7 days ahead. So the server runs
inside `time_machine.travel(RECORDED_NOW, tick=True)`: the clock starts two hours before the
recorded departure and keeps ticking. Every provider replays its fixtures, and the weather
fixture is the Woodridge -> Denver recording. No production code knows about this launcher.
"""

import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
WEATHER_FIXTURE = BACKEND_DIR / "weather" / "tests" / "fixtures" / "woodridge-denver.json"
DEFAULT_PORT = 8199


def main(argv: list[str]) -> None:
    port = int(argv[1]) if len(argv) > 1 else DEFAULT_PORT
    # Settings read these when Django loads them, so set them first.
    os.environ.update(
        {
            "DJANGO_SETTINGS_MODULE": "config.settings",
            "ROUTING_PROVIDER": "fixture",
            "GEOCODE_PROVIDER": "fixture",
            "WEATHER_PROVIDER": "fixture",
            "WEATHER_FIXTURE_PATH": str(WEATHER_FIXTURE),
            # No Trip interpretation models: E2E reads every description with the rules,
            # even when the shell exports these keys.
            "GROQ_API_KEY": "",
            "CLOUDFLARE_ACCOUNT_ID": "",
            "CLOUDFLARE_AI_TOKEN": "",
        }
    )
    sys.path.insert(0, str(BACKEND_DIR))

    import django
    import time_machine
    from django.core.management import call_command

    django.setup()
    from core.testing import RECORDED_NOW
    from geocoding import rate_limit
    from trip_text import rate_limit as interpret_rate_limit

    # Every Playwright worker calls from 127.0.0.1, so the per-IP limits would throttle
    # the suite itself: a fast run plans more than 60 trips a minute.
    rate_limit.LIMIT = 1_000_000
    interpret_rate_limit.LIMIT = 1_000_000

    with time_machine.travel(RECORDED_NOW, tick=True):
        # No autoreload: the reloader would restart the server in a child process,
        # outside the frozen clock.
        call_command("runserver", f"127.0.0.1:{port}", use_reloader=False)


if __name__ == "__main__":
    main(sys.argv)
