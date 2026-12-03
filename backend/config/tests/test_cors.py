"""CORS (ticket 15): the hosted frontend is a separate Render static site, so the API
answers cross-origin calls from that one origin only (CORS_ALLOWED_ORIGINS)."""

import pytest

FRONTEND = "https://truck.onrender.com"


@pytest.fixture
def hosted(settings):
    settings.CORS_ALLOWED_ORIGINS = [FRONTEND]
    return settings


def test_the_frontend_origin_may_read_the_health_check(client, hosted):
    response = client.get("/api/health", HTTP_ORIGIN=FRONTEND)

    assert response.status_code == 200
    assert response["Access-Control-Allow-Origin"] == FRONTEND


def test_any_other_origin_gets_no_cors_header(client, hosted):
    response = client.get("/api/health", HTTP_ORIGIN="https://evil.example")

    assert response.status_code == 200
    assert "Access-Control-Allow-Origin" not in response


def test_preflight_for_a_json_plan_post_is_allowed_for_the_frontend(client, hosted):
    response = client.options(
        "/api/plan",
        HTTP_ORIGIN=FRONTEND,
        HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
        HTTP_ACCESS_CONTROL_REQUEST_HEADERS="content-type",
    )

    assert response.status_code == 200
    assert response["Access-Control-Allow-Origin"] == FRONTEND
    assert "POST" in response["Access-Control-Allow-Methods"]
    assert "content-type" in response["Access-Control-Allow-Headers"].lower()
    # Browsers cache the preflight, so a Trip plan costs one OPTIONS per day, not per plan.
    assert int(response["Access-Control-Max-Age"]) >= 3600


def test_preflight_from_another_origin_is_not_allowed(client, hosted):
    response = client.options(
        "/api/plan",
        HTTP_ORIGIN="https://evil.example",
        HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
        HTTP_ACCESS_CONTROL_REQUEST_HEADERS="content-type",
    )

    assert "Access-Control-Allow-Origin" not in response


def test_error_responses_carry_the_cors_header_too(client, hosted):
    """The frontend must read an error body (e.g. a 400 for a bad plan_id) to show it."""
    response = client.get("/api/heatmap/not-a-plan-id", HTTP_ORIGIN=FRONTEND)

    assert response.status_code == 400
    assert response["Access-Control-Allow-Origin"] == FRONTEND


def test_local_dev_allows_no_cross_origin_caller(client):
    response = client.get("/api/health", HTTP_ORIGIN="http://localhost:5173")

    assert "Access-Control-Allow-Origin" not in response
