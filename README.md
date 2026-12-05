# Weather-Aware Truck Routing

A React + Django web app that helps a truck driver choose the safest route based on weather, load weight, and travel time. The product is called **Stormline**.

Built as the Spotter AI full stack developer assessment.

## Using the app

### Landing and Demo Trips

- `/` with no Trip values in the URL shows the landing: a hero over a map of North America, with **Plan a Trip** and **Demo Trips**. It sends no API request. Any Trip value in the URL skips the landing, and reloading a bare URL shows it again.
- The idle map shows up to eight decorative micro-trips and two to four weather pockets. Both are generated in the browser and are illustrative only; no weather request is made for them. A planned Trip keeps at most three trucks, clear of its Routes. None show while planning or during playback. With reduced motion they stay still.
- **Plan a Trip** eases the same map from North America to the US behind the Trip editor, which opens in Describe mode. Typing during the camera move is kept.
- **Demo Trips** lists four presets. **Run demo** plans one at the next full hour through `POST /api/plan` with the current forecast at each ETA. A demo session is read-only, unsaved and unshareable: it shows a "Demo Trip · Current forecast" banner and leaves only through **Plan your own Trip** or **Choose another demo**. It is not added to Recent trips and has no Share Trip or Update forecast.
- The Stormline mark returns to the landing. It asks before discarding unsaved edits, clears the Trip and the URL, and keeps Recent trips.

### Trip editor

The Trip editor is the only place to edit a Trip. It is a centered dialog on desktop and a bottom sheet on phones. It opens from Plan a Trip, on load when a link is incomplete or invalid (naming the bad fields), after **Reset**, and from **Edit Trip**, the Trip pill, the `/` key and the failure card. **Cancel** restores the Trip and its plan exactly.

- **Describe mode:** type a Trip in plain words in the command bar (up to 500 characters). Only Enter or **Interpret** sends `POST /api/trip/interpret`. The proposal card shows every Trip field and marks the values that came from your text. An ambiguous place must be chosen from its candidates. If the AI providers are unavailable, the built-in rules answer, or the card offers **Try Interpret again**; a rate limit shows when to retry. The Trip changes only on **Plan this Trip** or **Re-plan Trip**.
- **Map mode:** the field form. Place search is explicit: only Enter or **Search places** (three or more characters) sends a geocode request. A place can also come from **Choose on map**, which starts a picking session with a draggable pin and a local road snap, or from **Use current location**. A map click places a pin only inside a picking session. **Set as origin/destination** sends one reverse lookup and never plans. **Back to Trip** or Esc restores the endpoint.
- **Destination suggestions** and **Recent trips** (in the editor header) fill the draft. They never plan.
- Reset and an empty editor open in Describe mode. **Edit Trip** opens Map mode with the submitted Trip.

### Planning is explicit

Changing a field never plans. Only **Plan Trip** or **Re-plan Trip** submits a Trip, and a complete shared link plans once on load. While planning, one Waiting card shows (it also covers a server that is still waking up). The Trip plan draws on the map, then the result cards enter; a click or key press skips the reveal to its end. A failure shows one card with **Retry**, **Edit Trip** and, after a re-plan, **Return to previous plan**.

### The Trip plan

- **Trip card (left):** read-only. Its header reads "Planned" with the weekday, time and time zone of the Trip plan, next to **Units** and **Reset** (hidden in a demo). Its footer has **Edit Trip**, **Share Trip** and **Plan another Trip**. It collapses to an origin → destination pill.
- **Share Trip** uses the Web Share sheet where available, otherwise copies the link ("Trip link copied."). It makes no request. Opening a shared link plans that Trip once.
- **Route decision card (right):** one tab per Route with its letter, worst Risk level and total time including HOS. The leading Route's tab carries its label, picked in this order: **Fastest route · weather unavailable** (every Checkpoint is Unknown, so the fastest Route leads), **No safe route** (every Route has No Travel miles; the least-exposed one leads and none is called Recommended), **Best available** (the leading Route has some Unknown miles), then **Recommended**. Arrow keys switch tabs. The panel shows a comparative reason, the figures, an exposure bar, Level miles, the worst Checkpoint, key nodes and **View full journey**. Selecting a Route never moves the camera.
- **Routes on the map:** the selected Route is blue and alternatives are thin and neutral. With a fine hovering pointer, hovering a line, tab or lane previews that Route's key-node summary. Clicking a line selects it. **Focus Route** refits the selected Route.
- **Checkpoints:** after the reveal only the selected Route's key nodes show. **Show all Checkpoints** appears once the markers stand apart on screen. Clicking a key node or Checkpoint opens a Checkpoint card anchored next to it on the map, with **Previous** and **Next**. Esc closes it and returns focus.
- **Forecast source pill:** sits above the dock. Collapsed it names the providers; expanded it shows the providers, how long ago the forecast was updated, the coverage and the planned time. Once the forecast passes its `stale_at` time, **Update forecast** re-plans the same Trip through the standard Waiting state (a failure offers Return to previous plan). Without forecast data it says "Weather unavailable". It is hidden in demos.
- **Day Shift dock:** one lane per Route over the Trip's hours, with the Heatmap. Its header has playback, speed (0.5×, 1×, 2×), Chase or Route view (Drive Route only), Risk zones and **Retry Heatmap** after a Heatmap failure. Playback waits for the first Heatmap frame. The dock collapses to its control bar.
- **Drive Route** follows one Truck. The side cards slide away, and the Truck card stays anchored next to the moving Truck with the hour, mile, Risk, weather, next event, distance and ETA. **Play all** runs every Route together on a north-up overview. Off-duty rests and breaks fast-forward. **Exit** brings back the side cards and the view from before playback.

### Phone layout

On a phone the map stays primary and the results live in a draggable bottom sheet with **peek**, **half** and **full** heights. Peek shows the leading Route's label, its reason and its total time. A **Sheet height** button group is the handle's alternative for each height. The sheet's **Route** and **Trip** tabs hold the Route decision card and the Trip card, and the demo banner and forecast pill sit inside the sheet below the handle. The compact dock shows only the selected Route's lane; expanding the sheet shows every lane. Selecting a Checkpoint replaces the sheet content with its detail and **Back to Route** (no floating card on a phone). Playback hides the sheet and keeps compact controls; during Drive Route the Truck card's content sits in the compact dock. The sheet respects safe-area insets.

### Motion

Motion timings, such as the sheet's 400 ms rise and 300 ms snap, are tunable defaults kept as sequence data next to each feature. The choreography itself is a product decision. With reduced motion every sequence jumps or cross-fades to its final state, and the micro-trips and weather pockets stay still.

## Development

Requirements: Node 24 with pnpm 12 (`corepack enable`), [uv](https://docs.astral.sh/uv/) (it installs Python 3.13 itself), and [just](https://github.com/casey/just). Run `just` to list every command. Each recipe calls a root `package.json` script, so `pnpm <script>` works too.

```sh
just setup      # pnpm install (one root pnpm-lock.yaml) and uv sync for the backend
just dev        # Django API on :8000 and Vite on :5173, fixture providers
just dev-live   # the same, with the live Open-Meteo forecast
```

Open <http://localhost:5173>, press **Demo Trips** and run the **Woodridge, IL → Denver, CO** demo. Vite proxies `/api` to Django, so no CORS setup is needed.

By default every provider runs in **fixture** mode, replaying recorded TomTom and geocoding responses from `backend/*/tests/fixtures/`, so no API key is needed. In fixture mode only recorded Trips have a route. To call the real services, set these in the shell that runs `just dev`:

| Variable | Default | Purpose |
|---|---|---|
| `ROUTING_PROVIDER`, `WEATHER_PROVIDER`, `GEOCODE_PROVIDER` | `fixture` | `live` calls the real service |
| `TOMTOM_API_KEY` | empty | TomTom routing and search (server-side only) |
| `REDIS_URL` | empty | Shared cache; the in-process cache is used when unset |
| `PHOTON_BASE_URL` | `https://photon.komoot.io` | Geocoding |
| `OPEN_METEO_BASE_URL` | `https://api.open-meteo.com` | Forecasts |
| `WEATHER_FIXTURE_PATH` | empty | Recorded forecast replayed in fixture mode |
| `FORECAST_STALE_AFTER_S` | `10800` | Seconds after the forecast's update time when a Trip plan's forecast counts as out of date (`stale_at`) and Update forecast appears. A product decision |
| `GROQ_API_KEY` | empty | Optional. Turns on the Groq interpreter for Describe mode |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN` | empty | Optional, both needed. Turn on the Cloudflare Workers AI interpreter, tried after Groq |
| `DJANGO_SECRET_KEY`, `DJANGO_DEBUG`, `DJANGO_ALLOWED_HOSTS` | dev values | Production settings |

Describe mode works without any AI key: the built-in rule provider answers, and the response's `source` names the provider that did. When Groq or Workers AI is set but fails or times out, the next provider answers. Keys stay on the server and out of the logs; on Render set them in the dashboard (`sync: false`). `POST /api/trip/interpret` is rate-limited to 10 requests per minute per IP, and a 429 carries `Retry-After` and `retry_after_s`. Logs record the request id, provider, outcome and latency, never the text.

`POST /api/plan` returns a `forecast` block with `planned_at`, `providers`, `updated_at`, `stale_at` and `coverage`. NWS ages come from the forecast's issue time and Open-Meteo ages from the backend's fetch time; cache hits keep that time.

Root scripts:

```sh
pnpm lint:fix        # apply lint fixes and formatting (oxlint, oxfmt, ruff)
pnpm lint            # oxlint + oxfmt check + ruff (import rules: @/ alias, absolute Python imports)
pnpm typecheck       # tsc + mypy
pnpm test:unit       # frontend unit tests (Vitest)
pnpm test:api        # pytest
pnpm test:e2e        # every Playwright flow in Chromium; extra arguments go to Playwright
pnpm test:e2e:smoke  # four core specs in Chromium
pnpm test:e2e:all    # Chromium, plus the @cross-browser flows in Firefox and WebKit
pnpm test:e2e:cross  # only the @cross-browser flows, in Firefox and WebKit
pnpm gen:types       # regenerate frontend/src/shared/api/schema.d.ts from the OpenAPI schema
pnpm types:check     # fail if the committed types are stale
```

`pnpm test:e2e` is the gate for every change. `pnpm test:e2e:cross` (Firefox and WebKit, the few @cross-browser flows) and `pnpm test:e2e:all` run on demand or before a release, not on every change.

E2E runs with reduced motion. One Chromium-only smoke test, `e2e/full-motion.spec.ts`, runs with motion on. Tests wait for final states, never for animation time.

The `just` recipes wrap the same scripts:

```sh
just check         # typecheck, lint, stale types, unit and API tests
just test          # frontend unit tests and pytest
just test-api -k heatmap   # pytest; extra arguments go to pytest
just e2e           # Playwright E2E flows; extra arguments go to Playwright
just typecheck     # tsc + mypy
just lint          # oxlint + oxfmt check + ruff
just fmt           # format and apply safe lint fixes (oxfmt, oxlint, ruff)
just gen-types     # regenerate the API types
just types-check   # fail if the committed types are stale
```

The code layout and import rules are in [AGENTS.md](AGENTS.md). The wave 1 module seams are in [docs/seams/wave-1.md](docs/seams/wave-1.md).
