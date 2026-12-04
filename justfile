# Project commands. Run `just` to list them.
#
# The recipes call the root package.json scripts, which stay the single definition of each
# command: Render's build script and canopy's run allowlist read package.json, so both
# keep working. Arguments after a recipe go to the underlying tool, for example
# `just test-api -k heatmap` or `just e2e slider.spec.ts`.

set positional-arguments

# List the recipes.
default:
    @just --list --unsorted

# Install the frontend and root tooling (one root lockfile) and the backend.
setup:
    pnpm install
    uv sync --project backend

# Django API on :8000 and Vite on :5173, with fixture providers (no API keys).
dev: ports-free
    pnpm dev

# Like `dev`, but with the live Open-Meteo forecast (routing and geocoding stay recorded).
dev-live: ports-free
    WEATHER_PROVIDER=live pnpm dev

# Fail with the holder's command line when :8000 or :5173 is taken. Django has no port
# fallback, and Vite's silent move to :5174 leaves :5173 serving an old copy.
[private]
ports-free:
    #!/usr/bin/env bash
    busy=0
    for port in 8000 5173; do
      pid=$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN | head -n 1)
      if [ -n "$pid" ]; then
        echo "Port $port is in use by PID $pid: $(ps -o command= -p "$pid")" >&2
        busy=1
      fi
    done
    if [ "$busy" -eq 1 ]; then
      echo "Stop that process (kill <PID>), then run this recipe again." >&2
      exit 1
    fi

# Frontend unit tests and backend tests.
test:
    pnpm test

# Frontend unit tests (node --test).
test-unit:
    pnpm test:unit

# Backend tests (pytest); extra arguments go to pytest.
test-api *args:
    pnpm test:api "$@"

# Playwright E2E flows; extra arguments go to Playwright.
e2e *args:
    pnpm test:e2e "$@"

# tsc and mypy.
typecheck:
    pnpm typecheck

# oxlint, the oxfmt check and ruff.
lint:
    pnpm lint

# Format the frontend (oxfmt) and the backend (ruff), and apply safe lint fixes.
fmt:
    pnpm --filter frontend lint:fix
    uv run --directory backend ruff check --fix .
    uv run --directory backend ruff format .

# Regenerate frontend/src/shared/api/schema.d.ts from the OpenAPI schema.
gen-types:
    pnpm gen:types

# Fail if the committed API types are stale.
types-check:
    pnpm types:check

# Production frontend build.
build:
    pnpm build

# Everything CI runs: typecheck, lint, stale types, unit and API tests.
check: typecheck lint types-check test
