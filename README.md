# Weather-Aware Truck Routing

A React + Django web app that helps a truck driver choose the safest route based on weather, load weight, and travel time.

Built as the Spotter AI full stack developer assessment.

## Status

Work in progress.

## Development

Requirements: Node 24 with pnpm 12 (`corepack enable`), [uv](https://docs.astral.sh/uv/) (it installs Python 3.13 itself), and [just](https://github.com/casey/just). Run `just` to list every command. Each recipe calls a root `package.json` script, so `pnpm <script>` works too.

```sh
just setup      # pnpm install (one root pnpm-lock.yaml) and uv sync for the backend
just dev        # Django API on :8000 and Vite on :5173, fixture providers
just dev-live   # the same, with the live Open-Meteo forecast
```

Open <http://localhost:5173> and click the **Woodridge, IL → Denver, CO** Demo preset. Vite proxies `/api` to Django, so no CORS setup is needed.

By default every provider runs in **fixture** mode, replaying recorded TomTom and geocoding responses from `backend/*/tests/fixtures/`, so no API key is needed. In fixture mode only recorded Trips have a route. To call the real services, set these in the shell that runs `just dev`:

| Variable | Default | Purpose |
|---|---|---|
| `ROUTING_PROVIDER`, `WEATHER_PROVIDER`, `GEOCODE_PROVIDER` | `fixture` | `live` calls the real service |
| `TOMTOM_API_KEY` | empty | TomTom routing and search (server-side only) |
| `REDIS_URL` | empty | Shared cache; the in-process cache is used when unset |
| `PHOTON_BASE_URL` | `https://photon.komoot.io` | Geocoding |
| `OPEN_METEO_BASE_URL` | `https://api.open-meteo.com` | Forecasts |
| `WEATHER_FIXTURE_PATH` | empty | Recorded forecast replayed in fixture mode |
| `DJANGO_SECRET_KEY`, `DJANGO_DEBUG`, `DJANGO_ALLOWED_HOSTS` | dev values | Production settings |

Checks:

```sh
just check         # everything below except E2E
just test          # frontend unit tests and pytest
just test-api -k heatmap   # pytest; extra arguments go to pytest
just e2e           # Playwright E2E flows; extra arguments go to Playwright
just typecheck     # tsc + mypy
just lint          # oxlint + oxfmt check + ruff (import rules: @/ alias, absolute Python imports)
just fmt           # format and apply safe lint fixes (oxfmt, oxlint, ruff)
just gen-types     # regenerate frontend/src/shared/api/schema.d.ts from the OpenAPI schema
just types-check   # fail if the committed types are stale
```

The code layout and import rules are in [AGENTS.md](AGENTS.md). The wave 1 module seams are in [docs/seams/wave-1.md](docs/seams/wave-1.md).
