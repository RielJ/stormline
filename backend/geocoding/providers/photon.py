"""Live Photon GeocodeProvider (komoot's OSM geocoder; no API key).

One GET per call:

    {PHOTON_BASE_URL}/api?q=...&limit=...&lang=en&bbox=...
    {PHOTON_BASE_URL}/reverse?lat=...&lon=...&layer=street&radius=5&osm_tag=!highway:track...

Photon cannot filter by country, so the request is limited to a box around the US and
Canada and `parse_photon` drops every feature whose `countrycode` is not US or CA. Errors,
timeouts and HTTP 429 raise `GeocodeError` so the service fails over to TomTom Search.
"""

from collections.abc import Mapping
from typing import Any

import httpx

from core.http import ProviderHttp
from geocoding.providers.base import REVERSE_RADIUS_KM, GeocodeError
from geocoding.schemas import Country, Suggestion

HTTP_PROVIDER = "photon"
# The failover service gives Photon 1.5 s; this is only a hard stop for a direct call.
TIMEOUT_S = 5.0
# Box around the US (with Alaska and Hawaii) and Canada: minLon, minLat, maxLon, maxLat.
US_CA_BBOX = "-179.9,18.5,-52.0,83.5"
# Features outside the US and Canada still come back inside the box (Mexico, Greenland),
# so ask for extra and filter.
OVERFETCH = 3
MAX_LIMIT = 15

# photon.komoot.io answers 403 to httpx's default User-Agent; its usage policy asks for
# an identifying one.
USER_AGENT = "weather-truck-routing/1.0"

# Streets a truck cannot start on, left out of reverse lookups.
NOT_DRIVABLE = (
    "track", "path", "footway", "cycleway", "bridleway", "steps", "service", "pedestrian",
)  # fmt: skip

# Photon returns full state and province names; labels use the postal abbreviation.
REGION_ABBREVIATIONS: Mapping[str, str] = {
    # US states and DC
    "Alabama": "AL", "Alaska": "AK", "Arizona": "AZ", "Arkansas": "AR", "California": "CA",
    "Colorado": "CO", "Connecticut": "CT", "Delaware": "DE", "District of Columbia": "DC",
    "Florida": "FL", "Georgia": "GA", "Hawaii": "HI", "Idaho": "ID", "Illinois": "IL",
    "Indiana": "IN", "Iowa": "IA", "Kansas": "KS", "Kentucky": "KY", "Louisiana": "LA",
    "Maine": "ME", "Maryland": "MD", "Massachusetts": "MA", "Michigan": "MI",
    "Minnesota": "MN", "Mississippi": "MS", "Missouri": "MO", "Montana": "MT",
    "Nebraska": "NE", "Nevada": "NV", "New Hampshire": "NH", "New Jersey": "NJ",
    "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND",
    "Ohio": "OH", "Oklahoma": "OK", "Oregon": "OR", "Pennsylvania": "PA",
    "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", "Tennessee": "TN",
    "Texas": "TX", "Utah": "UT", "Vermont": "VT", "Virginia": "VA", "Washington": "WA",
    "West Virginia": "WV", "Wisconsin": "WI", "Wyoming": "WY",
    # Canadian provinces and territories
    "Alberta": "AB", "British Columbia": "BC", "Manitoba": "MB", "New Brunswick": "NB",
    "Newfoundland and Labrador": "NL", "Nova Scotia": "NS", "Northwest Territories": "NT",
    "Nunavut": "NU", "Ontario": "ON", "Prince Edward Island": "PE", "Quebec": "QC",
    "Québec": "QC", "Saskatchewan": "SK", "Yukon": "YT",
}  # fmt: skip


def _country(code: object) -> Country | None:
    if code == "US":
        return "US"
    if code == "CA":
        return "CA"
    return None


def _label(props: Mapping[str, Any]) -> str | None:
    """ "Woodridge, IL" or "Woodridge, Washington, DC"; None when the feature has no name."""
    street = " ".join(str(p) for p in (props.get("housenumber"), props.get("street")) if p)
    name = props.get("name") or street
    if not name:
        return None
    parts: list[str] = [str(name)]
    for key in ("city", "state"):
        value = props.get(key)
        if not value:
            continue
        value = REGION_ABBREVIATIONS.get(str(value), str(value)) if key == "state" else value
        if str(value) not in parts:
            parts.append(str(value))
    return ", ".join(parts)


def parse_photon(body: Any) -> list[Suggestion]:
    """Photon GeoJSON → Suggestions in the US and Canada, in Photon's order, deduplicated.

    Raises GeocodeError when the body is not a FeatureCollection.
    """
    if not isinstance(body, Mapping) or not isinstance(body.get("features"), list):
        raise GeocodeError("Photon returned a response the app could not read.")
    out: list[Suggestion] = []
    seen: set[str] = set()
    for feature in body["features"]:
        if not isinstance(feature, Mapping):
            continue
        props = feature.get("properties") or {}
        country = _country(props.get("countrycode"))
        if country is None:
            continue
        try:
            lon, lat = feature["geometry"]["coordinates"][:2]
            lat, lon = float(lat), float(lon)
        except (KeyError, TypeError, ValueError):
            continue
        label = _label(props)
        if label is None or label in seen:
            continue
        seen.add(label)
        out.append(Suggestion(label=label, lat=lat, lon=lon, country=country))
    return out


def _region(props: Mapping[str, Any]) -> str | None:
    state = props.get("state")
    return REGION_ABBREVIATIONS.get(str(state), str(state)) if state else None


def _reverse_label(props: Mapping[str, Any]) -> str | None:
    """ "Salina, KS" in a town; "County Road I, Seward County, KS" out of one."""
    region = _region(props)
    town = props.get("city") or props.get("locality") or props.get("district")
    if town:
        return ", ".join(str(p) for p in (town, region) if p)
    county = props.get("county")
    if county and not str(county).endswith("County"):
        county = f"{county} County"
    parts = [str(p) for p in (props.get("name"), county, region) if p]
    return ", ".join(parts) if parts else None


def parse_photon_reverse(body: Any) -> Suggestion | None:
    """Photon `/reverse` GeoJSON → the first street in the US or Canada, or None.

    Raises GeocodeError when the body is not a FeatureCollection.
    """
    if not isinstance(body, Mapping) or not isinstance(body.get("features"), list):
        raise GeocodeError("Photon returned a response the app could not read.")
    for feature in body["features"]:
        if not isinstance(feature, Mapping):
            continue
        props = feature.get("properties") or {}
        country = _country(props.get("countrycode"))
        if country is None:
            continue
        try:
            lon, lat = feature["geometry"]["coordinates"][:2]
            lat, lon = float(lat), float(lon)
        except (KeyError, TypeError, ValueError):
            continue
        label = _reverse_label(props)
        if label:
            return Suggestion(label=label, lat=lat, lon=lon, country=country)
    return None


class PhotonGeocodeProvider:
    name = "photon"

    def __init__(
        self,
        base_url: str,
        transport: httpx.AsyncBaseTransport | None = None,
        *,
        timeout_s: float = TIMEOUT_S,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.http = ProviderHttp(HTTP_PROVIDER, transport=transport, timeout_s=timeout_s)

    async def suggest(self, q: str, limit: int = 5) -> list[Suggestion]:
        params = {
            "q": q,
            "limit": str(min(limit * OVERFETCH, MAX_LIMIT)),
            "lang": "en",
            "bbox": US_CA_BBOX,
        }
        return parse_photon(await self._get("/api", params))[:limit]

    async def reverse(self, lat: float, lon: float) -> Suggestion | None:
        params: list[tuple[str, str]] = [
            ("lat", f"{lat:.5f}"),
            ("lon", f"{lon:.5f}"),
            ("layer", "street"),
            ("radius", str(REVERSE_RADIUS_KM)),
            ("limit", "1"),
            ("lang", "en"),
            *(("osm_tag", f"!highway:{v}") for v in NOT_DRIVABLE),
        ]
        return parse_photon_reverse(await self._get("/reverse", params))

    async def _get(self, path: str, params: Any) -> Any:
        """GET a Photon endpoint and return its JSON; every failure is a GeocodeError."""
        try:
            response = await self.http.get(
                f"{self.base_url}{path}", params=params, headers={"User-Agent": USER_AGENT}
            )
        except httpx.TimeoutException as exc:
            raise GeocodeError("Photon did not answer in time.") from exc
        except httpx.HTTPError as exc:
            raise GeocodeError("Could not reach Photon.") from exc
        if response.status_code == httpx.codes.TOO_MANY_REQUESTS:
            raise GeocodeError("Photon rate-limited the request.")
        if response.status_code != httpx.codes.OK:
            raise GeocodeError(f"Photon answered HTTP {response.status_code}.")
        try:
            return response.json()
        except ValueError as exc:
            raise GeocodeError("Photon returned a response the app could not read.") from exc
