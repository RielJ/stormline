"""Live TomTom Search GeocodeProvider (the fallback when Photon fails).

One GET per call:

    https://api.tomtom.com/search/2/search/{query}.json?countrySet=US,CA&typeahead=true&...
    https://api.tomtom.com/search/2/reverseGeocode/{lat},{lon}.json?radius=5000&...

`countrySet` limits results to the US and Canada; `parse_tomtom_search` checks it again.
The API key is only sent as the `key` query parameter. `core.http` logs the path without
the query string, and error messages never echo the URL.
"""

from collections.abc import Mapping
from typing import Any
from urllib.parse import quote

import httpx

from core.http import ProviderHttp
from geocoding.providers.base import REVERSE_RADIUS_KM, GeocodeError
from geocoding.schemas import Country, Suggestion

BASE_URL = "https://api.tomtom.com/search/2/search"
REVERSE_URL = "https://api.tomtom.com/search/2/reverseGeocode"
HTTP_PROVIDER = "tomtom_search"
TIMEOUT_S = 5.0


def _country(code: object) -> Country | None:
    if code == "US":
        return "US"
    if code == "CA":
        return "CA"
    return None


def _label(result: Mapping[str, Any]) -> str | None:
    address = result.get("address") or {}
    freeform = address.get("freeformAddress")
    poi_name = (result.get("poi") or {}).get("name")
    if poi_name and freeform:
        return f"{poi_name}, {freeform}"
    return str(freeform or poi_name) if (freeform or poi_name) else None


def parse_tomtom_search(body: Any) -> list[Suggestion]:
    """TomTom Search results → Suggestions in the US and Canada, deduplicated by label.

    Raises GeocodeError when the body has no `results` list.
    """
    if not isinstance(body, Mapping) or not isinstance(body.get("results"), list):
        raise GeocodeError("TomTom Search returned a response the app could not read.")
    out: list[Suggestion] = []
    seen: set[str] = set()
    for result in body["results"]:
        if not isinstance(result, Mapping):
            continue
        country = _country((result.get("address") or {}).get("countryCode"))
        if country is None:
            continue
        try:
            lat = float(result["position"]["lat"])
            lon = float(result["position"]["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        label = _label(result)
        if label is None or label in seen:
            continue
        seen.add(label)
        out.append(Suggestion(label=label, lat=lat, lon=lon, country=country))
    return out


def parse_tomtom_reverse(body: Any) -> Suggestion | None:
    """TomTom Reverse Geocode → the first street address in the US or Canada, or None.

    A result with no `streetName` is a bare geography (a county, a state): no road is near,
    so it is None. Raises GeocodeError when the body has no `addresses` list.
    """
    if not isinstance(body, Mapping) or not isinstance(body.get("addresses"), list):
        raise GeocodeError("TomTom Search returned a response the app could not read.")
    for result in body["addresses"]:
        if not isinstance(result, Mapping):
            continue
        address = result.get("address") or {}
        country = _country(address.get("countryCode"))
        street = address.get("streetName")
        if country is None or not street:
            continue
        try:
            lat_s, lon_s = str(result["position"]).split(",")
            lat, lon = float(lat_s), float(lon_s)
        except (KeyError, ValueError):
            continue
        region = address.get("countrySubdivisionCode") or address.get("countrySubdivision")
        town = address.get("municipality")
        if town:
            parts = [town, region]
        else:
            county = address.get("countrySecondarySubdivision")
            parts = [street, f"{county} County" if county else None, region]
        label = ", ".join(str(p) for p in parts if p)
        return Suggestion(label=label, lat=lat, lon=lon, country=country)
    return None


class TomTomSearchProvider:
    name = "tomtom_search"

    def __init__(
        self,
        api_key: str,
        transport: httpx.AsyncBaseTransport | None = None,
        *,
        base_url: str = BASE_URL,
        reverse_url: str = REVERSE_URL,
        timeout_s: float = TIMEOUT_S,
    ) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.reverse_url = reverse_url.rstrip("/")
        self.http = ProviderHttp(HTTP_PROVIDER, transport=transport, timeout_s=timeout_s)

    async def suggest(self, q: str, limit: int = 5) -> list[Suggestion]:
        if not self.api_key:
            raise GeocodeError("TomTom Search is not configured (TOMTOM_API_KEY is not set).")
        params = {
            "key": self.api_key,
            "countrySet": "US,CA",
            "typeahead": "true",
            "limit": str(limit),
            "language": "en-US",
        }
        url = f"{self.base_url}/{quote(q, safe='')}.json"
        return parse_tomtom_search(await self._get(url, params))[:limit]

    async def reverse(self, lat: float, lon: float) -> Suggestion | None:
        if not self.api_key:
            raise GeocodeError("TomTom Search is not configured (TOMTOM_API_KEY is not set).")
        params = {
            "key": self.api_key,
            "radius": str(REVERSE_RADIUS_KM * 1000),
            "language": "en-US",
            "filter": "BackRoads",
        }
        url = f"{self.reverse_url}/{lat:.5f},{lon:.5f}.json"
        return parse_tomtom_reverse(await self._get(url, params))

    async def _get(self, url: str, params: Mapping[str, str]) -> Any:
        """GET a TomTom Search URL and return its JSON; every failure is a GeocodeError."""
        try:
            response = await self.http.get(url, params=dict(params))
        except httpx.TimeoutException as exc:
            raise GeocodeError("TomTom Search did not answer in time.") from exc
        except httpx.HTTPError as exc:
            # str(exc) can hold the URL with the key, so it is never shown.
            raise GeocodeError("Could not reach TomTom Search.") from exc
        if response.status_code == httpx.codes.TOO_MANY_REQUESTS:
            raise GeocodeError("TomTom Search rate-limited the request.")
        if response.status_code != httpx.codes.OK:
            raise GeocodeError(f"TomTom Search answered HTTP {response.status_code}.")
        try:
            return response.json()
        except ValueError as exc:
            raise GeocodeError("TomTom Search returned a response the app could not read.") from exc
