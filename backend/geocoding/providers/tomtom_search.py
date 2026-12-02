"""Live TomTom Search GeocodeProvider (the fallback when Photon fails).

One GET per call:

    https://api.tomtom.com/search/2/search/{query}.json?countrySet=US,CA&typeahead=true&...

`countrySet` limits results to the US and Canada; `parse_tomtom_search` checks it again.
The API key is only sent as the `key` query parameter. `core.http` logs the path without
the query string, and error messages never echo the URL.
"""

from collections.abc import Mapping
from typing import Any
from urllib.parse import quote

import httpx

from core.http import ProviderHttp
from geocoding.providers.base import GeocodeError
from geocoding.schemas import Country, Suggestion

BASE_URL = "https://api.tomtom.com/search/2/search"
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


class TomTomSearchProvider:
    name = "tomtom_search"

    def __init__(
        self,
        api_key: str,
        transport: httpx.AsyncBaseTransport | None = None,
        *,
        base_url: str = BASE_URL,
        timeout_s: float = TIMEOUT_S,
    ) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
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
        try:
            response = await self.http.get(url, params=params)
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
            body = response.json()
        except ValueError as exc:
            raise GeocodeError("TomTom Search returned a response the app could not read.") from exc
        return parse_tomtom_search(body)[:limit]
