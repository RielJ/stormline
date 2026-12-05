"""render.yaml (ticket 15) agrees with the code it deploys.

Render itself is out of reach in tests, so these check what would otherwise only fail on
the hosted app: a misspelled variable the settings never read, a secret in the repo, or the
two services pointing at the wrong hostnames.
"""

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[3]
BLUEPRINT = yaml.safe_load((ROOT / "render.yaml").read_text())
SETTINGS_SOURCE = (ROOT / "backend" / "config" / "settings.py").read_text()

# Read by Render's build, not by Django.
PLATFORM_VARS = {"PYTHON_VERSION"}


def service(**match: str) -> dict[str, Any]:
    found = [s for s in BLUEPRINT["services"] if all(s.get(k) == v for k, v in match.items())]
    assert len(found) == 1, match
    first: dict[str, Any] = found[0]
    return first


API = service(type="web", runtime="python")
STATIC = service(type="web", runtime="static")
CACHE = service(type="keyvalue")


def env(svc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {e["key"]: e for e in svc["envVars"]}


def test_every_service_is_on_the_free_plan():
    assert API["plan"] == "free"
    assert CACHE["plan"] == "free"
    assert "plan" not in STATIC  # static sites are always free


@pytest.mark.parametrize("key", sorted(set(env(API)) - PLATFORM_VARS))
def test_every_api_variable_is_read_by_the_settings(key):
    assert re.search(rf"\(\s*\"{key}\"", SETTINGS_SOURCE), f"settings.py never reads {key}"


def test_no_secret_is_in_the_repo():
    api = env(API)
    assert api["TOMTOM_API_KEY"] == {"key": "TOMTOM_API_KEY", "sync": False}
    assert api["DJANGO_SECRET_KEY"] == {"key": "DJANGO_SECRET_KEY", "generateValue": True}


def test_production_runs_the_live_providers_without_debug():
    api = env(API)
    assert api["DJANGO_DEBUG"]["value"] == "false"
    for key in ("ROUTING_PROVIDER", "WEATHER_PROVIDER", "GEOCODE_PROVIDER"):
        assert api[key]["value"] == "live"


def _onrender_service(url: str) -> str:
    """The service part of an https://<name>[-suffix].onrender.com URL."""
    match = re.fullmatch(r"https://([a-z0-9-]+)\.onrender\.com", url)
    assert match, f"{url!r} is not an https://….onrender.com origin without a trailing slash"
    return match.group(1)


def _names_service(host: str, name: str) -> bool:
    """Render's hostname for a service: its name, or its name plus a -xxxx suffix."""
    return re.fullmatch(rf"{re.escape(name)}(-[a-z0-9]{{4}})?", host) is not None


def test_the_frontend_and_the_api_point_at_each_other():
    api_host = _onrender_service(env(STATIC)["VITE_API_BASE_URL"]["value"])
    web_host = _onrender_service(env(API)["CORS_ALLOWED_ORIGINS"]["value"])
    assert _names_service(api_host, API["name"])
    assert _names_service(web_host, STATIC["name"])


def test_redis_url_comes_from_the_private_key_value_instance():
    assert env(API)["REDIS_URL"]["fromService"] == {
        "type": "keyvalue",
        "name": CACHE["name"],
        "property": "connectionString",
    }
    assert CACHE["ipAllowList"] == []
    assert CACHE["region"] == API["region"]


def test_the_api_starts_the_asgi_app_on_renders_port():
    assert "config.asgi:application" in API["startCommand"]
    assert "--port $PORT" in API["startCommand"]
    assert API["healthCheckPath"] == "/api/health"


def test_the_static_site_serves_the_spa():
    assert STATIC["staticPublishPath"] == "frontend/dist"
    assert {"type": "rewrite", "source": "/*", "destination": "/index.html"} in STATIC["routes"]
    assert env(STATIC)["NODE_VERSION"]["value"] == "24"
