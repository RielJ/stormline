# Weather-Aware Truck Routing

A React + Django web app that helps a truck driver choose the safest route based on weather, load weight, and travel time.

Built as the Spotter AI full stack developer assessment.

## Status

Work in progress.

## Development

Requirements: Node 24 with pnpm 12 (`corepack enable`), and [uv](https://docs.astral.sh/uv/) (it installs Python 3.13 itself).

```sh
pnpm install            # frontend and root tooling (one root pnpm-lock.yaml)
uv sync --project backend
pnpm dev                # Django API on :8000 and Vite on :5173
```

Open <http://localhost:5173> and click the **Woodridge, IL → Denver, CO** Demo preset. Vite proxies `/api` to Django, so no CORS setup is needed.

By default every provider runs in **fixture** mode, replaying recorded TomTom and geocoding responses from `backend/*/tests/fixtures/`, so no API key is needed. In fixture mode only recorded Trips have a route. To call the real services, set these in the shell that runs `pnpm dev`:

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
pnpm test:api      # pytest
pnpm typecheck     # tsc + mypy
pnpm lint          # oxlint + oxfmt check + ruff (import rules: @/ alias, absolute Python imports)
pnpm --filter frontend format   # format the frontend with oxfmt
pnpm gen:types     # regenerate frontend/src/shared/api/schema.d.ts from the OpenAPI schema
pnpm types:check   # fail if the committed types are stale
```

The code layout and import rules are in [AGENTS.md](AGENTS.md). The wave 1 module seams are in [docs/seams/wave-1.md](docs/seams/wave-1.md).
