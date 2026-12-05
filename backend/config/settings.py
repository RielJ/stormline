"""Django settings.

Every environment variable is declared here, with a safe default for local development.
Production values come from `render.yaml` (ticket 15): DJANGO_DEBUG=false turns on the
deploy settings below, and then DJANGO_SECRET_KEY is required. The backend stores no domain
data (ADR-0008): there is no database.
"""

import os
from pathlib import Path
from typing import Literal

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def _env_list(name: str, default: str = "") -> list[str]:
    """A comma-separated variable as a list, items trimmed, empty items dropped."""
    return [item.strip() for item in _env(name, default).split(",") if item.strip()]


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
# The key signs every plan_id (ADR-0008), so every instance must share it: render.yaml
# generates it once. Production refuses to start without one rather than sign with a
# public default.
SECRET_KEY = _env("DJANGO_SECRET_KEY")
if not SECRET_KEY:
    if not DEBUG:
        raise ImproperlyConfigured(
            "DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is false: it signs plan_id."
        )
    SECRET_KEY = "dev-only-insecure-secret-key-change-me"

# localhost stays allowed on Render: its port detector probes the service on localhost.
ALLOWED_HOSTS = _env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
# Render sets RENDER_EXTERNAL_HOSTNAME (e.g. truck-api.onrender.com) on every web service.
if (render_host := _env("RENDER_EXTERNAL_HOSTNAME")) and render_host not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append(render_host)

INSTALLED_APPS = [
    "django.contrib.staticfiles",
    "corsheaders",
    "ninja",
]

MIDDLEWARE = [
    # First, so even an early error response carries the CORS header the browser needs.
    "corsheaders.middleware.CorsMiddleware",
    "config.middleware.ClientIpMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

# ---------------------------------------------------------------- CORS
# Decided in ticket 15: the hosted frontend is a separate Render static site that calls the
# API's own onrender.com URL (built with VITE_API_BASE_URL), and the API allows exactly that
# origin. Chosen over a static-site rewrite of /api/* because a rewrite proxy would put one
# more hop (with its own timeout and client address) in front of the long Heatmap call and
# the 90 s cold start. Local dev needs no CORS: Vite proxies /api, so the list is empty.
CORS_ALLOWED_ORIGINS = [o.rstrip("/") for o in _env_list("CORS_ALLOWED_ORIGINS")]
CORS_URLS_REGEX = r"^/api/.*$"
# A Trip plan is a JSON POST, so it needs a preflight; let the browser keep it for a day.
CORS_PREFLIGHT_MAX_AGE = 86_400
# A 429 from POST /api/trip/interpret says when to retry; the browser shows it inline.
CORS_EXPOSE_HEADERS = ["Retry-After"]

# ---------------------------------------------------------------- client IP
# The per-IP rate limits (geocoding.rate_limit) read REMOTE_ADDR. Behind Render it is a
# load balancer, the same for everyone, and X-Forwarded-For starts with whatever the client
# sent. Cloudflare fronts every onrender.com service and overwrites CF-Connecting-IP with
# the real client, so render.yaml sets CLIENT_IP_HEADER=CF-Connecting-IP. Empty: trust none.
CLIENT_IP_HEADER = _env("CLIENT_IP_HEADER")

# ---------------------------------------------------------------- HTTPS (production)
# Render terminates TLS and forwards the scheme in X-Forwarded-Proto.
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    # Render's health checks and port detector speak plain HTTP inside its network.
    SECURE_REDIRECT_EXEMPT = [r"^api/health$"]
    SECURE_HSTS_SECONDS = 31_536_000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    # No sessions or CSRF are used (no login, no forms); set anyway so a later one is safe.
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True

SILENCED_SYSTEM_CHECKS = [
    # CSRF guards cookie-authenticated forms. The API sets no cookies and has no login, and
    # Ninja views are CSRF-exempt, so the middleware would protect nothing.
    "security.W003",
    # HSTS preload is a promise for a whole registrable domain; onrender.com is Render's.
    "security.W021",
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
# In-process by default; Redis when REDIS_URL is set (shared across instances, and it
# outlives a free web service spinning down). render.yaml feeds REDIS_URL from a free
# Render Key Value instance; without it the in-process cache plus the signed plan_id
# rebuild (ADR-0008) still answer every request, only with more provider calls.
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
# Trip interpretation (trip_text): each remote model runs only when its credentials are
# set; with none, the deterministic rule provider reads every Trip description.
GROQ_API_KEY = _env("GROQ_API_KEY")
CLOUDFLARE_ACCOUNT_ID = _env("CLOUDFLARE_ACCOUNT_ID")
CLOUDFLARE_AI_TOKEN = _env("CLOUDFLARE_AI_TOKEN")

# "fixture" (default) replays recorded responses; "live" calls the real service.
ROUTING_PROVIDER: ProviderMode = _provider_mode("ROUTING_PROVIDER")
WEATHER_PROVIDER: ProviderMode = _provider_mode("WEATHER_PROVIDER")
GEOCODE_PROVIDER: ProviderMode = _provider_mode("GEOCODE_PROVIDER")

PHOTON_BASE_URL = _env("PHOTON_BASE_URL", "https://photon.komoot.io")
OPEN_METEO_BASE_URL = _env("OPEN_METEO_BASE_URL", "https://api.open-meteo.com")
# Shared secret for the Open-Meteo proxy Worker (infra/open-meteo-proxy). Empty: no header,
# for calling api.open-meteo.com directly.
OPEN_METEO_PROXY_TOKEN = _env("OPEN_METEO_PROXY_TOKEN")
# api.weather.gov asks every client to identify itself with a contact in the User-Agent.
NWS_USER_AGENT = _env("NWS_USER_AGENT", "(stormline, https://github.com/RielJ/stormline)")

# Fixture locations (recorded provider responses, replayed in fixture mode).
ROUTING_FIXTURE_DIR = BASE_DIR / "routing" / "tests" / "fixtures" / "tomtom"
GEOCODE_FIXTURE_DIR = BASE_DIR / "geocoding" / "tests" / "fixtures"
# Optional recorded hourly forecast replayed by the fixture WeatherProvider. Empty: every
# Checkpoint is Unknown.
WEATHER_FIXTURE_PATH = _env("WEATHER_FIXTURE_PATH")
# Seconds after a Trip plan's forecast update time (`forecast.updated_at`) at which the
# forecast counts as stale (`forecast.stale_at`). The 3-hour threshold is a product
# decision and matches the Open-Meteo cache (weather.providers.open_meteo.CACHE_TTL_S);
# the client only compares the current time with `stale_at`.
FORECAST_STALE_AFTER_S = int(_env("FORECAST_STALE_AFTER_S", "10800"))

# Maximum concurrent in-flight HTTP requests per provider (core.http).
PROVIDER_CONCURRENCY = {
    "tomtom_routing": 4,
    "tomtom_search": 4,
    "photon": 4,
    "open_meteo": 4,
    "nws": 4,
    "groq": 4,
    "workers_ai": 4,
}

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {
        "providers": {"handlers": ["console"], "level": "INFO"},
        # Open-Meteo 429s with the limit hit (reason=minutely|hourly|daily), and one line
        # per Heatmap with its failed batches: what to read in Render's logs.
        "weather": {"handlers": ["console"], "level": "INFO"},
        "heatmap": {"handlers": ["console"], "level": "INFO"},
        # httpx logs full URLs at INFO, and TomTom puts the key in the query string.
        "httpx": {"handlers": ["console"], "level": "WARNING", "propagate": False},
        "httpcore": {"handlers": ["console"], "level": "WARNING", "propagate": False},
    },
}
