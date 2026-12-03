# Open-Meteo recordings

Real responses from the free Open-Meteo forecast API (`https://api.open-meteo.com`), recorded
on 2026-12-02 at about 23:50 UTC, the evening before the recorded TomTom departure
(2026-12-03T14:00Z). Each `<name>.request.json` is the exact JSON body the live provider
(`weather/providers/open_meteo.py`) POSTed to `/v1/forecast`; `<name>.json` is the response
body as received. Tests replay them through `httpx.MockTransport`; no test calls Open-Meteo.

| File | Request | Notes |
| --- | --- | --- |
| `woodridge-denver.json` | 12 points along the Woodridge → Denver route (0.1° cells), hours 2026-12-03T13:00 to 2026-12-04T18:00 UTC | A JSON list in request order. Rain across Illinois, Iowa and Nebraska; snow from western Nebraska into Denver (up to 1.02 in/h at Denver). `X-RateLimit-Cost: 12.0`. |
| `vail-pass-single.json` | 1 point (39.5, -106.2), same hours | A single location comes back as a JSON object, not a list. |
| `error-end-hour-out-of-range.json` | `end_hour` past the 16-day forecast range | HTTP 400 with `{"error": true, "reason": ...}`. |

Units in every recording: wind and gusts `mp/h`, rain, showers and snowfall `inch`
(snowfall is snow depth: Open-Meteo divides centimetres by 2.54), time `unixtime`.
Rain, showers, snowfall and gusts are preceding-hour values stamped at the end of the hour.

## Findings from the live checks

- **Billing per location**: a POST with N locations returned `X-RateLimit-Cost: N.0`
  (2 locations: 2.0, 12 locations: 12.0, 22 locations: 22.0). Open-Meteo's server code
  (`ForecastApiResult.calculateQueryWeight`) sums `max(1, variables / 10 * max(1, days / 14))`
  over the locations, so with 5 variables and under 14 days each location costs exactly one
  call. Batching saves round trips, not quota.
- **POST on the free API**: accepted with a JSON body (`latitude`/`longitude` as arrays,
  `start_hour`/`end_hour` as one-element arrays applied to every location). Only POSTs that
  carry an API key are refused on the free host.
- **Forecast range**: an `end_hour` past today + 15 days (UTC) is an HTTP 400, so the
  provider clamps the window to 23:00 UTC of that day.
