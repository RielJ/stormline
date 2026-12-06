"""Production settings (ticket 15): what render.yaml sets must give a deployable Django.

Settings are read once at import, so each case runs `config/settings.py` afresh under the
environment Render would give the web service. Only `manage.py` cases need a new process.
"""

import json
import os
import runpy
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from django.conf import global_settings
from django.core.exceptions import ImproperlyConfigured

BACKEND = Path(__file__).resolve().parents[2]
# 50 random-looking characters, like the value render.yaml's generateValue produces.
SECRET = "kq3v8Zr1mN0pX7tY2wB5cH9dF4gJ6sL1aE8uI3oP0zR7xT2nM5"

PRODUCTION = {
    "DJANGO_DEBUG": "false",
    "DJANGO_SECRET_KEY": SECRET,
    "RENDER_EXTERNAL_HOSTNAME": "truck-api.onrender.com",
    "CORS_ALLOWED_ORIGINS": "https://truck.onrender.com",
    "ROUTING_PROVIDER": "live",
    "WEATHER_PROVIDER": "live",
    "GEOCODE_PROVIDER": "live",
}

SETTINGS_KEYS = [
    "DEBUG",
    "SECRET_KEY",
    "ALLOWED_HOSTS",
    "CORS_ALLOWED_ORIGINS",
    "SECURE_SSL_REDIRECT",
    "SECURE_PROXY_SSL_HEADER",
    "SECURE_REDIRECT_EXEMPT",
    "SECURE_HSTS_SECONDS",
    "NWS_USER_AGENT",
    "CLIENT_IP_HEADER",
    "CACHES",
    "DATABASES",
]


APP_ENV_PREFIXES = ("DJANGO_", "RENDER", "CORS_", "REDIS_", "NWS_", "CLIENT_IP")


def _is_app_setting(name: str) -> bool:
    return name.startswith(APP_ENV_PREFIXES) or name.endswith("_PROVIDER")


def _clean_env(**extra: str) -> dict[str, str]:
    """The test process's environment minus every setting the app reads, plus `extra`."""
    env = {k: v for k, v in os.environ.items() if not _is_app_setting(k)}
    env.update(extra)
    return env


LoadSettings = Callable[..., dict[str, Any]]


@pytest.fixture
def load_settings(monkeypatch: pytest.MonkeyPatch) -> LoadSettings:
    """Run `config/settings.py` under exactly `env` and return SETTINGS_KEYS as JSON values,
    with Django's defaults for keys the module leaves unset."""

    def load(**env: str) -> dict[str, Any]:
        for name in [k for k in os.environ if _is_app_setting(k)]:
            monkeypatch.delenv(name)
        for name, value in env.items():
            monkeypatch.setenv(name, value)
        module = runpy.run_path(str(BACKEND / "config" / "settings.py"))
        values = {k: module.get(k, getattr(global_settings, k, None)) for k in SETTINGS_KEYS}
        loaded: dict[str, Any] = json.loads(json.dumps(values))
        return loaded

    return load


def manage(*args: str, **env: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "manage.py", *args],
        cwd=BACKEND,
        env=_clean_env(**env),
        capture_output=True,
        text=True,
        timeout=60,
    )


def test_local_defaults_are_unchanged(load_settings: LoadSettings):
    s = load_settings()

    assert s["DEBUG"] is True
    assert s["ALLOWED_HOSTS"] == ["localhost", "127.0.0.1"]
    # Local dev is same-origin through the Vite proxy: no cross-origin caller is allowed.
    assert s["CORS_ALLOWED_ORIGINS"] == []
    assert s["SECURE_SSL_REDIRECT"] is False
    assert s["CLIENT_IP_HEADER"] == ""
    assert s["CACHES"]["default"]["BACKEND"].endswith("LocMemCache")
    assert s["DATABASES"] == {}


def test_production_settings_come_from_the_environment(load_settings: LoadSettings):
    s = load_settings(**PRODUCTION)

    assert s["DEBUG"] is False
    assert s["SECRET_KEY"] == SECRET
    # The Render hostname is allowed, and so is localhost for Render's port detector.
    assert "truck-api.onrender.com" in s["ALLOWED_HOSTS"]
    assert "localhost" in s["ALLOWED_HOSTS"]
    assert s["CORS_ALLOWED_ORIGINS"] == ["https://truck.onrender.com"]
    assert s["SECURE_SSL_REDIRECT"] is True
    assert s["SECURE_PROXY_SSL_HEADER"] == ["HTTP_X_FORWARDED_PROTO", "https"]
    assert s["SECURE_HSTS_SECONDS"] > 0


def test_production_passes_check_deploy():
    result = manage("check", "--deploy", "--fail-level", "WARNING", **PRODUCTION)

    assert result.returncode == 0, result.stdout + result.stderr


def test_production_refuses_to_start_without_a_secret_key(load_settings: LoadSettings):
    """The key signs every plan_id, so a missing one must stop the deploy, not fall back."""
    env = {k: v for k, v in PRODUCTION.items() if k != "DJANGO_SECRET_KEY"}

    with pytest.raises(ImproperlyConfigured, match="DJANGO_SECRET_KEY"):
        load_settings(**env)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("https://a.onrender.com", ["https://a.onrender.com"]),
        (
            " https://a.onrender.com/ , https://b.example ",
            ["https://a.onrender.com", "https://b.example"],
        ),
    ],
)
def test_cors_origins_are_trimmed_and_lose_a_trailing_slash(load_settings, raw, expected):
    s = load_settings(**{**PRODUCTION, "CORS_ALLOWED_ORIGINS": raw})

    assert s["CORS_ALLOWED_ORIGINS"] == expected


def test_redis_url_switches_the_cache_to_redis(load_settings: LoadSettings):
    s = load_settings(REDIS_URL="redis://red-abc:6379")

    assert s["CACHES"]["default"]["BACKEND"].endswith("RedisCache")
    assert s["CACHES"]["default"]["LOCATION"] == "redis://red-abc:6379"


def test_the_nws_user_agent_is_a_setting_with_a_default(load_settings: LoadSettings):
    default = "(stormline, https://github.com/RielJ/stormline)"
    assert load_settings()["NWS_USER_AGENT"] == default
    custom = "(weather-truck-routing, ops@example.com)"
    assert load_settings(NWS_USER_AGENT=custom)["NWS_USER_AGENT"] == custom


def test_https_redirect_spares_the_health_check(client, settings, load_settings):
    """Render's health checks and port detector call the service over plain HTTP."""
    settings.SECURE_SSL_REDIRECT = True
    settings.SECURE_REDIRECT_EXEMPT = load_settings(**PRODUCTION)["SECURE_REDIRECT_EXEMPT"]

    assert client.get("/api/health").status_code == 200
    assert client.get("/api/geocode/suggest", {"q": "woodridge"}).status_code == 301
    secure = client.get("/api/health", HTTP_X_FORWARDED_PROTO="https", secure=True)
    assert secure.status_code == 200
