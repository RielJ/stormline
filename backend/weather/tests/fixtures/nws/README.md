# NWS recordings

Real responses from the National Weather Service API (`https://api.weather.gov`), recorded
on **2026-12-03 at 02:27:23 UTC**, about 11.5 hours before the recorded TomTom departure
(2026-12-03T14:00Z). Freeze the clock there (time-machine) when replaying them.

Each file is the response body as received, unedited. Every request sent
`User-Agent: (spotter-truck-routing, https://github.com/RielJ/spotter-truck-routing)` and
`Accept: application/geo+json`. Tests replay them through `httpx.MockTransport`; no test
calls NWS.

| File | Request | Status |
| --- | --- | --- |
| `points-woodridge.json` | `GET /points/41.747,-88.0503` (the Woodridge, IL preset) | 200, grid `LOT/62,66`, `America/Chicago` |
| `gridpoints-woodridge.json` | `GET /gridpoints/LOT/62,66` | 200 |
| `points-north-platte.json` | `GET /points/41.1239,-100.7654` (North Platte, NE, on I-80) | 200, grid `LBF/68,39`, `America/Chicago` |
| `gridpoints-north-platte.json` | `GET /gridpoints/LBF/68,39` | 200 |
| `points-denver.json` | `GET /points/39.7392,-104.9903` (the Denver, CO preset) | 200, grid `BOU/63,62`, `America/Denver` |
| `gridpoints-denver.json` | `GET /gridpoints/BOU/63,62` | 200 |
| `points-toronto-404.json` | `GET /points/43.6532,-79.3832` (Toronto, ON) | 404, `application/problem+json`, title "Data Unavailable For Requested Point" |

The grid URL comes from `properties.forecastGridData` in each points response. Points take
at most 4 decimals.

## What the gridpoints look like

| Layer | `uom` | Shape |
| --- | --- | --- |
| `windSpeed` | `wmoUnit:km_h-1` | A value held over each interval (`PT1H` to `PT12H`) |
| `windGust` | `wmoUnit:km_h-1` | A value held over each interval (`PT1H` to `PT10H`) |
| `quantitativePrecipitation` | `wmoUnit:mm` | An amount for the whole interval (`PT1H`, `PT3H`, `PT5H` or `PT6H`); liquid equivalent, melted snow included |
| `snowfallAmount` | `wmoUnit:mm` | A snow depth amount for the whole interval (`PT1H`, `PT3H`, `PT5H` or `PT6H`) |

`validTime` is `<ISO start>/<ISO 8601 duration>`, for example
`2026-12-02T15:00:00+00:00/PT3H`. Intervals start before the recording time (the grid's
`validTimes` begins at 13:00 to 17:00 UTC on 2026-12-02), and many values are `0`.

## Findings

- **The horizon differs by layer.** Wind and gusts run to about 2026-12-10T00:00Z.
  Precipitation and snowfall end at 2026-12-06T00:00Z for LOT and LBF (last interval
  `2026-12-05T18:00/PT6H`), but run to 2026-12-10 for BOU. A Checkpoint past the
  precipitation horizon has no complete forecast.
- **Weather in the recording.** Woodridge: rain only (up to 4.3 mm in an interval), no snow.
  North Platte: rain only (up to 8.4 mm), gusts to 63 km/h. Denver: snow, up to 68.6 mm in one
  `PT6H` interval, with gusts to 50 km/h.
- **Units.** Wind arrives in km/h and amounts in mm, so each layer needs its `uom` converted to
  mph and inches.
- **Toronto.** Canadian points get a 404 from `/points`. Those Checkpoints become Unknown.
