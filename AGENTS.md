# AGENTS.md

## Code layout

Code is grouped by feature, not by layer. Feature names follow the domain glossary.

### Frontend (`frontend/src/`)

- `features/<feature>/`: everything for one feature (components, hooks, map layers, store slice), for example `trip-form`, `routes`, `checkpoints`, `rest-stops`, `risk`, `recommendation`, `heatmap`, `playback`, `stress-scenario`.
- `shared/`: code used by several features: shadcn/ui components, the API client, generated API types and the map shell.
- `app/`: the app entry point, providers and the page that assembles the features.
- Imports: use the `@/` alias (`@/features/routes/route-card`, `@/shared/ui/button`). `./` is allowed only for files in the same folder. Never import with `../`; oxlint rejects it.
- Lint with oxlint (`frontend/.oxlintrc.json`) and format with oxfmt (`frontend/.oxfmtrc.json`). There is no eslint or prettier. Run `pnpm --filter frontend lint:fix` to apply fixes and formatting.
- A feature may import any file of another feature. There is no index-only rule.

### Backend (`backend/`)

This follows the common Django layout and PEP 8 import rules.

- `config/`: the Django project package: settings, root URLs, ASGI/WSGI and the Ninja API that mounts each feature's router.
- One package per feature at the backend root, for example `trip_plan`, `routing`, `checkpoints`, `rest_stops`, `weather`, `risk`, `ranking`, `geocoding`, `heatmap`, plus `core` for code shared across features (cache, HTTP client, settings helpers).
- Inside a feature: `api.py` (Ninja router), `schemas.py` (Pydantic), `providers/` (external services, each with live and fixture implementations), pure domain modules with no I/O, and `tests/` with `fixtures/`.
- Feature packages are plain Python packages. Add one to `INSTALLED_APPS` only if it needs a Django feature such as models or management commands.
- Imports are absolute and rooted at `backend/` (`from routing.providers import RoutingProvider`). Relative imports (`from .x`, `from ..x`) are not used; ruff rule TID252 rejects them.

## Agent skills

Agent docs, tickets, the glossary and ADRs live under `.pi/`, which is local and untracked. They may be missing in a fresh clone; if so, proceed without them.

### Issue tracker

Local markdown tickets under `.pi/scratch/<feature>/`. See `.pi/docs/agents/issue-tracker.md`.

### Triage labels

The five default roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), recorded as `Status:` lines. See `.pi/docs/agents/triage-labels.md`.

### Domain docs

Single-context: `.pi/GLOSSARY.md` and `.pi/docs/adr/`. Where a skill says `GLOSSARY.md` or `docs/adr/` at the repo root, use these `.pi/` paths instead. See `.pi/docs/agents/domain.md`.
