"""Django settings.

Every wave 1 environment variable is declared here, with a safe default for local
development. The backend stores no domain data (ADR-0008): there is no database.
"""

import os
from pathlib import Path
from typing import Literal

BASE_DIR = Path(__file__).resolve().parent.parent


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def _env_bool(name: str, default: bool) -> bool:
    raw = _env(name)
    if not raw:
        return default
    return raw.lower() in {"1", "true", "yes", "on"}


ProviderMode = Literal["fixture", "live"]


def _provider_mode(name: str) -> ProviderMode:
    raw = _env(name, "fixture").lower()
    if raw == "live":
        return "live"
    if raw == "fixture":
        return "fixture"
    raise ValueError(f"{name} must be 'fixture' or 'live', got {raw!r}")


# ---------------------------------------------------------------- core Django
DEBUG = _env_bool("DJANGO_DEBUG", True)
SECRET_KEY = _env("DJANGO_SECRET_KEY") or "dev-only-insecure-secret-key-change-me"
ALLOWED_HOSTS = [h for h in _env("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if h]

INSTALLED_APPS = [
    "django.contrib.staticfiles",
    "ninja",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": ["django.template.context_processors.request"]},
    }
]

# No database (ADR-0008).
DATABASES: dict[str, dict[str, str]] = {}

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True

STATIC_URL = "static/"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# ---------------------------------------------------------------- cache
# In-process by default; Redis when REDIS_URL is set (shared across instances).
REDIS_URL = _env("REDIS_URL")
CACHES: dict[str, dict[str, object]]
if REDIS_URL:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": REDIS_URL,
        }
    }
else:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "truck-routing",
            # Weather is cached per 0.1° cell and forecast hour: a 400-cell, 49-hour
            # Heatmap alone is about 20,000 small entries.
            "OPTIONS": {"MAX_ENTRIES": 100_000},
        }
    }

# ---------------------------------------------------------------- providers
# Keys stay server-side (spec: Hosting).
TOMTOM_API_KEY = _env("TOMTOM_API_KEY")

# "fixture" (default) replays recorded responses; "live" calls the real service.
ROUTING_PROVIDER: ProviderMode = _provider_mode("ROUTING_PROVIDER")
WEATHER_PROVIDER: ProviderMode = _provider_mode("WEATHER_PROVIDER")
GEOCODE_PROVIDER: ProviderMode = _provider_mode("GEOCODE_PROVIDER")

PHOTON_BASE_URL = _env("PHOTON_BASE_URL", "https://photon.komoot.io")
OPEN_METEO_BASE_URL = _env("OPEN_METEO_BASE_URL", "https://api.open-meteo.com")

# Fixture locations (recorded provider responses, replayed in fixture mode).
ROUTING_FIXTURE_DIR = BASE_DIR / "routing" / "tests" / "fixtures" / "tomtom"
GEOCODE_FIXTURE_DIR = BASE_DIR / "geocoding" / "tests" / "fixtures"
# Optional recorded hourly forecast replayed by the fixture WeatherProvider. Empty: every
# Checkpoint is Unknown.
WEATHER_FIXTURE_PATH = _env("WEATHER_FIXTURE_PATH")

# Maximum concurrent in-flight HTTP requests per provider (core.http).
PROVIDER_CONCURRENCY = {
    "tomtom_routing": 4,
    "tomtom_search": 4,
    "photon": 4,
    "open_meteo": 4,
    "nws": 4,
}

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {
        "providers": {"handlers": ["console"], "level": "INFO"},
        # httpx logs full URLs at INFO, and TomTom puts the key in the query string.
        "httpx": {"handlers": ["console"], "level": "WARNING", "propagate": False},
        "httpcore": {"handlers": ["console"], "level": "WARNING", "propagate": False},
    },
}
