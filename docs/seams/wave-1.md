# Wave 1 seams

Ticket 01 built the walking skeleton. Every later wave 1 ticket fills one or more stubs listed here. The stubs already return safe values, so the app runs end to end. Fill the stubs you own and keep their signatures. Ask the 01 owner (or the feature parent) before changing a shared schema. To change the API shape, edit the `schemas.py` that owns it, then run `pnpm gen:types` and commit the regenerated `frontend/src/shared/api/schema.d.ts`. `pnpm types:check` fails when the committed types are stale.

## Request flow

`POST /api/plan` (`trip_plan/api.py`, operation `createPlan`) → `trip_plan.service.build_trip_plan(req, now=None) -> PlanResponse`. The service hides every step below behind that one call. It is the main test seam.

| # | Step | Module and function | Filled by | Stub today |
|---|---|---|---|---|
| 1 | validate | `trip_plan/validation.py` `validate_trip(req: PlanRequest, now: datetime) -> None`. Raise `core.errors.ApiError(400, "invalid_trip", message, field)` | 08 | no-op |
| 2 | route | `RoutingProvider.routes(origin, destination, depart_utc, gvw_kg, via=None, max_alternatives=2) -> list[Route]`; live provider in `routing/providers/tomtom.py` | 02 | live raises `NotImplementedError`; fixture replays the recordings |
| 3 | more routes | `routing/alternates.py` `async ensure_routes(provider, query: RouteQuery, routes) -> (routes, notice: str \| None)` | 09 | returns its input, notice `None` |
| 4 | checkpoints | `checkpoints/sampling.py` `place_checkpoints(polyline, distance_mi, interval_mi) -> list[CheckpointPlacement]` (position, distance_mi, owned_mi) | 03 | origin and destination, half the miles each |
| 5 | drive time | `checkpoints/drive_time.py` `drive_time_at(profile: list[ProfilePoint], distance_mi) -> float` (seconds) | 03 | linear over the total |
| 6 | rest stops | `rest_stops/hos.py` `plan_rest_stops(route: Route, depart_utc, hos: bool) -> list[RestStop]` and `rest_offset_before(rest_stops, distance_mi) -> float` (seconds) | 07 | `[]` and `0` |
| 7 | ETA | `trip_plan/eta.py`: `eta_at(depart_utc, profile, rest_stops, distance_mi)` = departure + `drive_time_at(d)` + `rest_offset_before(d)`; `total_time_s(drive_time_s, rest_stops)` = drive time + rest durations | 01 (done) | real |
| 8 | weather at ETA | `WeatherProvider.hourly(points, start_utc=None, end_utc=None) -> list[HourlySeries \| None]`, then `weather/forecast_lookup.py` `conditions_at(series, eta_utc) -> ConditionValues \| None` | 04 | `None`, so every Checkpoint is Unknown |
| 9 | risk | `risk/rules.py` `grade(values: ConditionValues, load_lb) -> Grade` | 04 | not called while step 8 returns `None` |
| 10 | ranking | `ranking/ranking.py` `rank_routes(routes: list[RankingRoute]) -> RankingResult` | 06 (wave 2) | input order; recommends the first Route |

Geocoding endpoints (ticket 08, `geocoding/api.py`), both rate-limited per IP:

- `GET /api/geocode/suggest?q` returns `list[Suggestion]`. It tries Photon and fails over to TomTom Search, keeps only US/CA results and caches them for 24 h.
- `GET /api/geocode/timezone?lat&lon` returns `TimeZoneOut`. The departure field uses it to show the origin's time zone and default to the next hour there.

How the service handles each outcome:

- When `conditions_at` returns `None`, the service marks the Checkpoint `risk_level: "unknown"` and does not call `grade`.
- `RoutingError(no_route=True)` becomes HTTP 502 `no_route`. Any other `RoutingError` becomes 502 `routing_failed`. In both cases the message is safe to show the user.
- `WeatherError` turns that batch's series into `None` (Unknown).
- Departure is read in the origin's time zone: `trip_plan/timezone.py` `timezone_at(lat, lon)` and `local_to_utc(naive, tz)`.
- GVW = 35,000 lb tractor + load, capped at 80,000 lb, sent in kg (`trip_plan/gvw.py`).
- `plan_id` is `trip_plan/plan_id.py` `encode_plan_id(req)` / `decode_plan_id(s)`, signed with Django signing using salt `trip_plan.plan_id.v1`.

## Schemas (full contract now)

Every `schemas.py` already holds the full wave 1 contract. Fields a ticket has not filled yet are optional or empty.

- `routing/schemas.py`:
  - `LatLon`.
  - `Waypoint(LatLon)` with `side: "left" | "right" | "near" | None`.
  - `ProfilePoint(distance_mi, drive_time_s)`.
  - `Route(id, polyline [[lon, lat]], distance_mi, drive_time_s, profile)`.
  - `RouteQuery(origin, destination, depart_utc, gvw_kg)`.
- `checkpoints/schemas.py`:
  - `CheckpointPlacement` (internal).
  - `Checkpoint` (API: position, distance_mi, eta_utc, owned_mi, wind/rain/snow/gust, levels, risk_level, deciding_condition, load_rule).
- `rest_stops/schemas.py`:
  - Internal `RestStop` (carries `distance_mi` and has `duration_s`).
  - API `RestStopOut {position, start_utc, end_utc, kind: "break" | "off_duty"}`.
- `weather/schemas.py`:
  - `ConditionValues` (mph, in/hr).
  - `HourlySeries`, with times in Unix seconds. Accumulated values are stamped at the end of the hour (ADR-0004).
- `risk/schemas.py`: `RiskLevel`, `CheckpointRiskLevel` (adds `unknown`), `Condition`, `LoadRuleId`, `RISK_SCORE`, `ConditionLevels`, `Grade`.
- `ranking/schemas.py`: `LevelMiles`, `RouteSummary`, `RankingCheckpoint`, `RankingRoute`, `Recommendation`, `RankingResult`, `DecidingTier`.
- `geocoding/schemas.py`: `Suggestion {label, lat, lon, country: "US" | "CA"}` and `TimeZoneOut {timezone}` (IANA zone, `"UTC"` when none is found).
- `trip_plan/schemas.py`: `Place`, `PlanRequest`, `PlanRoute`, `PlanResponse`.
- `core/errors.py`: `ErrorOut {code, message, field}` and `ApiError(status, code, message, field=None)`. Codes: `invalid_trip | no_route | routing_failed | provider_failed | rate_limited`. `rate_limited` is HTTP 429 from the per-IP limit on the geocoding endpoints.
- Response models subclass `core.api_model.ResponseModel`, so fields with defaults are still `required` in OpenAPI and in the generated TS.

## Providers

Interfaces are `typing.Protocol`s in `{routing,weather,geocoding}/providers/base.py`, each with its error class (`RoutingError`, `WeatherError`, `GeocodeError`). `core/providers.py` picks the implementation from settings (`ROUTING_PROVIDER`, `WEATHER_PROVIDER`, `GEOCODE_PROVIDER`, each `fixture` by default or `live`) through these functions:

- `routing_provider()`
- `weather_provider(scenario)`, since moved: `weather.forecast` now picks the weather source per use (Checkpoints or Heatmap) and owns batching and failure
- `geocode_provider()`

The fixture implementations work like this:

- **Routing** (`routing/providers/fixture.py`):
  - It replays `routing/tests/fixtures/tomtom/<slug>.json`. The trip slug is the nearest recorded origin and destination within ±0.5°: `woodridge-denver`, `chicago-minneapolis`, `chicago-dallas` or `chicago-toronto`.
  - Via calls replay `via-{side}.json` and are keyed by `Waypoint.side`, not by coordinates.
  - Bodies are parsed by `routing/tomtom_parse.py` `parse_tomtom_routes(body, id_prefix="r")`. Route ids are `r0…`, and via routes are `via-{side}-N`.
  - The provider records `.calls` for tests.
  - The recordings use `departAt` 2026-12-03T14:00:00Z (08:00 America/Chicago). Do not edit or re-record them without asking the user.
- **Weather** (`weather/providers/fixture.py`): it replays one JSON file, `{"default": HourlySeries?, "points": [{lat, lon, series}]}`. Each point takes the nearest entry within `radius_deg`, then `default`, then `None`. Without a path, every point is `None`.
- **Geocoding** (`geocoding/providers/fixture.py`): it replays `geocoding/tests/fixtures/<provider>/<slug(q)>.json`.

Shared helpers in `core/`:

- `cache.py`: `cache_key(namespace, *parts)` and `async cached(key, ttl_s, fetch) -> (value, hit)`. It uses the Django cache: locmem by default, Redis when `REDIS_URL` is set.
- `http.py`: `ProviderHttp(provider)` wraps httpx async with a per-provider concurrency cap (`PROVIDER_CONCURRENCY` in settings), plus `log_provider_call`.

### Test helpers (`core/testing.py`)

- `use_providers(routing=…, weather=…, geocode=…)` is a context manager that injects fakes or fixtures into the registry.
- `routing_fixture()`, `weather_fixture(path)` and `geocode_fixture()` build the fixture providers on the committed recordings.
- `plan_request(**overrides)` returns a valid Woodridge → Denver request body that departs at the recorded time.
- `RECORDED_NOW` is a "now" two hours before the recorded departure. Freeze time with `time_machine.travel(RECORDED_NOW, tick=False)`.
- See `trip_plan/tests/test_plan_api.py` for the pattern.

## Frontend seams

- **`shared/api/`**:
  - `schema.d.ts` is generated and never edited by hand.
  - `types.ts` holds the aliases: `PlanRequest`, `PlanResponse`, `PlanRoute`, `Checkpoint`, `RestStop`, `RouteSummary`, `Recommendation`, `ProfilePoint`, `Suggestion`, `RiskLevel`, `IntervalMi`, `Scenario`, `LonLat`.
  - `client.ts`: `apiPost`, `apiGet` and `ApiRequestError`.
  - `plan-query.ts`: `usePlanQuery(request)`.
- **`shared/map/`**: `MapShell({ layers, fitTo, children })` (MapLibre through react-map-gl, OpenFreeMap tiles, deck.gl interleaved overlay) and `boundsOf`.
- **`app/plan-page.tsx`**: composes `useRouteLayers`, `useCheckpointLayers` and `useRestStopLayers` into the map, plus the route cards.
- **`features/trip-form/trip-store.ts`** (Zustand `useTripStore`) holds origin, destination, departureLocal, loadLb (25,000), intervalMi (25), hos (true), scenario ("live") and hoveredRouteId. `usePlanRequest()` builds the request, or returns `null` until origin and destination are set.

| Stub file (under `frontend/src/features/`) | Owner | Contract |
|---|---|---|
| `trip-form/fields/origin-destination.tsx`, `fields/departure-time.tsx`, `fields/presets.tsx`, `trip-form/url-sync.ts` (`useUrlSync()`), `geocoding/use-place-suggestions.ts` (`usePlaceSuggestions(q) -> Suggestion[]`) | 08 | fields write to `useTripStore` |
| `trip-form/fields/interval.tsx`, `checkpoints/checkpoint-layer.ts` (`useCheckpointLayers(plan) -> Layer[]`), `checkpoints/checkpoint-tooltip.tsx` | 03 | |
| `trip-form/fields/load-weight.tsx`, `risk/risk-style.ts` (`riskStyle(cp) -> {color, icon, label}`; stub is grey Unknown), `risk/risk-details.tsx` (stub `null`, rendered inside the checkpoint tooltip) | 04 | |
| `trip-form/fields/hos.tsx`, `rest-stops/rest-stop-layer.ts` (`useRestStopLayers(plan) -> Layer[]`; stub has no layer), `rest-stops/route-total-time.tsx` (stub `null`, rendered by the route card) | 07 | |
| `routes/` (`route-layer.ts` `useRouteLayers`, `route-bounds.ts`, `route-cards.tsx`) | 02 | |

## Backend file owners after 01

- **02**: `routing/providers/tomtom.py` and its tests.
- **09**: `routing/alternates.py` and its tests.
- **03**: `checkpoints/sampling.py`, `checkpoints/drive_time.py`, `checkpoints/tests/`.
- **04**: `risk/rules.py`, `risk/tests/`, `weather/forecast_lookup.py`, `weather/tests/`.
- **07**: `rest_stops/hos.py`, `rest_stops/tests/`.
- **08**:
  - `geocoding/api.py`, `geocoding/service.py`, `geocoding/rate_limit.py`
  - `geocoding/providers/photon.py`, `geocoding/providers/tomtom_search.py`
  - `geocoding/tests/`
  - `trip_plan/validation.py`, `trip_plan/tests/test_validation_api.py`

## Tooling notes

- The dependencies and lockfiles (`pnpm-lock.yaml`, `backend/uv.lock`) are fixed for wave 1. Later wave 1 nodes do not touch them.
- `maplibre-gl` is pinned to `~5.24`. deck.gl 9.4's `MapboxOverlay` reads `map.transform`, which MapLibre 6 removed ([visgl/deck.gl#10501](https://github.com/visgl/deck.gl/issues/10501)).
- The frontend uses `typescript` `~7.0` (the native port; eslint was replaced by oxlint and oxfmt). TypeScript 7 has no JS compiler API, so openapi-typescript lives in its own workspace package, `scripts/gen-types/`, with TypeScript 6.
- The API client is a small typed `fetch` wrapper, not openapi-fetch, because openapi-fetch's `Readable<>` widens the `[lon, lat]` tuples.
- mypy uses the pydantic plugin. It is strict on the pure modules and relaxed for `*.tests.*`.
- Import rules: oxlint bans `../` with the message "use the @/ alias", and ruff TID252 bans all relative imports.
