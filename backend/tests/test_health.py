from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_root_endpoint() -> None:
    response = client.get("/")
    assert response.status_code == 200
    payload = response.json()
    assert payload["service"] == "Personal Accountant"
    assert payload["status"] == "running"


def test_health_endpoint() -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["default_currency"] == "INR"
    assert payload["default_currency_symbol"] == "₹"
    assert set(payload["integrations"].keys()) == {
        "database_configured",
        "supabase_configured",
        "ai_configured",
    }

