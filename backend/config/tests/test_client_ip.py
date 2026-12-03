"""Client IP behind Render's proxies (ticket 15).

On Render every request reaches the app from a Render load balancer, so REMOTE_ADDR is
the same for every visitor and the per-IP rate limits would be one shared bucket.
X-Forwarded-For can't be trusted (Render appends to whatever the client sent), but
Cloudflare, which fronts every onrender.com service, overwrites CF-Connecting-IP with the
real client. CLIENT_IP_HEADER names the header to trust; empty (local) trusts none.
"""

import pytest
import time_machine

from core.testing import use_providers
from geocoding.rate_limit import LIMIT
from geocoding.tests.test_failover import FakeProvider

PROXY = "10.0.0.5"


@pytest.fixture
def behind_cloudflare(settings):
    settings.CLIENT_IP_HEADER = "CF-Connecting-IP"


def suggest(client, *, cf_ip: str | None = None, xff: str | None = None):
    headers = {"REMOTE_ADDR": PROXY}
    if cf_ip is not None:
        headers["HTTP_CF_CONNECTING_IP"] = cf_ip
    if xff is not None:
        headers["HTTP_X_FORWARDED_FOR"] = xff
    return client.get("/api/geocode/suggest", {"q": "woodridge"}, **headers)


@pytest.fixture
def frozen_window():
    with (
        use_providers(geocode=FakeProvider("photon")),
        time_machine.travel("2026-12-03T12:00:05Z", tick=False),
    ):
        yield


def test_visitors_behind_the_same_proxy_get_their_own_rate_limit(
    client, behind_cloudflare, frozen_window
):
    for _ in range(LIMIT):
        assert suggest(client, cf_ip="198.51.100.10").status_code == 200

    assert suggest(client, cf_ip="198.51.100.10").status_code == 429
    assert suggest(client, cf_ip="198.51.100.11").status_code == 200


def test_x_forwarded_for_is_never_trusted(client, behind_cloudflare, frozen_window):
    for i in range(LIMIT):
        suggest(client, cf_ip="198.51.100.20", xff=f"192.0.2.{i}")

    assert suggest(client, cf_ip="198.51.100.20", xff="192.0.2.250").status_code == 429


def test_a_request_without_the_header_keeps_the_connecting_address(
    client, behind_cloudflare, frozen_window
):
    for _ in range(LIMIT):
        suggest(client)

    assert suggest(client).status_code == 429
    assert suggest(client, cf_ip="198.51.100.30").status_code == 200


def test_locally_the_header_is_ignored(client, frozen_window):
    """Without CLIENT_IP_HEADER anyone could pick their own bucket by sending it."""
    for i in range(LIMIT):
        suggest(client, cf_ip=f"198.51.100.{i}")

    assert suggest(client, cf_ip="198.51.100.200").status_code == 429
