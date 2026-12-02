# Ticket 01 verification: preset click draws the Route and fits the map

![Woodridge → Denver preset after one click: 3 Routes drawn, r0 recommended, map fitted](01-preset-route.png)

The screenshot was taken in `pnpm dev` (Chrome, 1280×633) after one click on **Woodridge, IL → Denver, CO**, with the providers in fixture mode. The fixture provider replays the recorded TomTom response, which holds 3 Routes:

| Route | Distance | Drive time |
|---|---|---|
| r0 (recommended, blue) | 987 mi | 13 h 34 min |
| r1 | 1,143 mi | 16 h 02 min |
| r2 | 1,331 mi | 18 h 58 min |

The map tiles come from OpenFreeMap, and the camera frames all three Routes.

## How the click reaches the map

1. **Preset chip.** `frontend/src/features/trip-form/fields/presets.tsx`: `onClick` calls `useTripStore.setTrip({ origin, destination, departureLocal: nextHourLocal("America/Chicago"), loadLb: 42_000 })`.
2. **Request.** `frontend/src/features/trip-form/trip-store.ts` `usePlanRequest()` builds a `PlanRequest` once origin and destination are set. Then `frontend/src/shared/api/plan-query.ts` `usePlanQuery(request)` (TanStack Query) runs `apiPost("/api/plan", request)`. In dev, Vite proxies `/api` to Django on :8000.
3. **Backend.**
   - `backend/trip_plan/api.py` → `build_trip_plan`.
   - `core.providers.routing_provider()` returns `FixtureRoutingProvider`, which replays `backend/routing/tests/fixtures/tomtom/woodridge-denver.json` through `routing/tomtom_parse.py`.
   - The response is `{plan_id, timezone, routes[{id, polyline, distance_mi, drive_time_s, …}], recommendation}`.
4. **Route layer.** `frontend/src/features/routes/route-layer.ts` `useRouteLayers(plan)` returns one deck.gl `PathLayer` with `getPath: (route) => route.polyline` (`[lon, lat]` pairs). The recommended Route is blue and drawn on top.
5. **Fit.**
   - `frontend/src/app/plan-page.tsx` computes `fitTo = routeBounds(plan)`.
   - `frontend/src/features/routes/route-bounds.ts` takes `boundsOf` over every polyline point.
   - The page passes `layers` and `fitTo` to `MapShell`.
6. **Map.** `frontend/src/shared/map/map-shell.tsx` renders the react-map-gl `<Map mapStyle={OPENFREEMAP_STYLE}>` (`https://tiles.openfreemap.org/styles/liberty`) with `<DeckOverlay layers={layers} />`, an interleaved `MapboxOverlay`. Its effect calls `mapRef.current.fitBounds(fitTo, { padding: 48, duration: 1200 })` whenever `fitTo` changes.

## Reproduce

```sh
pnpm install && uv sync --project backend
pnpm dev
# open http://localhost:5173 and click "Woodridge, IL → Denver, CO"
```

You can also check the API alone:

```sh
curl -s -X POST localhost:5173/api/plan -H 'content-type: application/json' \
  -d '{"origin":{"label":"Woodridge, IL","lat":41.747,"lon":-88.0503},"destination":{"label":"Denver, CO","lat":39.7392,"lon":-104.9903},"departure_local":"2026-12-03T08:00","load_lb":42000}'
```

The automated check of the same seam is `pnpm test:api` (`backend/trip_plan/tests/test_plan_api.py`).

`maplibre-gl` is pinned to `~5.24`. With MapLibre 6, deck.gl 9.4's overlay throws `Cannot read properties of undefined (reading 'height')` on every frame and no Route draws ([visgl/deck.gl#10501](https://github.com/visgl/deck.gl/issues/10501)).
