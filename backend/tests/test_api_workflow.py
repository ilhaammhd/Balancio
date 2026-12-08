from datetime import date, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app
from app.repositories.factory import get_repository
from app.repositories.local_sqlite import LocalSQLiteRepository


def _setup_isolated_client(tmp_path: Path) -> TestClient:
    db_file = str(tmp_path / "test_finance.db")
    repo = LocalSQLiteRepository(db_file)
    app.dependency_overrides[get_repository] = lambda: repo
    return TestClient(app)


def test_full_financial_workflow_and_demo_isolation(tmp_path: Path) -> None:
    client = _setup_isolated_client(tmp_path)
    today = date.today()
    month_str = today.strftime("%Y-%m")
    next_payday = (today + timedelta(days=10)).isoformat()
    upcoming_due_day = (today + timedelta(days=3)).day

    try:
        # 1. Onboarding
        ob = client.post(
            "/api/v1/onboarding",
            json={
                "full_name": "Amit",
                "currency_code": "INR",
                "currency_symbol": "₹",
                "monthly_income_expected": "50000.00",
                "salary_day": 1,
                "next_payday": next_payday,
                "starting_balance": "10000.00",
                "monthly_savings_target": "5000.00",
                "commitments": [
                    {"title": "Electricity Bill", "amount": "1500.00", "due_day": upcoming_due_day}
                ],
                "categories": ["Coffee"],
            },
        )
        assert ob.status_code == 200
        assert ob.json()["onboarding_completed"] is True

        # 2. Record expense transaction & verify dashboard math
        tx_res = client.post(
            "/api/v1/transactions",
            json={
                "type": "expense",
                "amount": "500.00",
                "category_name": "Food & Dining",
                "occurred_on": today.isoformat(),
                "merchant": "Zomato",
                "notes": "Dinner",
            },
        )
        assert tx_res.status_code == 201
        tx_id = tx_res.json()["id"]

        # Edit transaction
        upd = client.put(f"/api/v1/transactions/{tx_id}", json={"amount": "600.00"})
        assert upd.status_code == 200
        assert upd.json()["amount"] == "600.00"

        # Create monthly budget
        b_res = client.post(
            "/api/v1/budgets",
            json={
                "category_name": "Food & Dining",
                "period_month": month_str,
                "limit_amount": "500.00",
            },
        )
        assert b_res.status_code == 201

        # Create savings goal & protected reserve contribution
        g_res = client.post(
            "/api/v1/savings/goals",
            json={"name": "Emergency Fund", "target_amount": "20000.00", "is_protected": True},
        )
        assert g_res.status_code == 201
        goal_id = g_res.json()["id"]

        c_res = client.post(
            "/api/v1/savings/contributions",
            json={
                "goal_id": goal_id,
                "amount": "2000.00",
                "contributed_on": today.isoformat(),
                "allocation_type": "reserve",
            },
        )
        assert c_res.status_code == 201

        # Dashboard check: 10000 - 600 = 9400 recorded; 1500 commitment + 2000 reserve => 5900 discretionary
        dash = client.get(f"/api/v1/dashboard?month={month_str}")
        assert dash.status_code == 200
        snap = dash.json()["snapshot"]
        assert snap["recorded_balance"] == "9400.00"
        assert snap["reserved_commitments"] == "1500.00"
        assert snap["protected_savings_reserved"] == "2000.00"
        assert snap["discretionary_remaining"] == "5900.00"
        assert snap["days_until_payday"] == 10
        assert snap["daily_safe_to_spend"] == "590.00"
        assert snap["budget_statuses"][0]["status"] == "exceeded"

        # 3. AI Accountant query & transaction confirmation
        ai_q = client.post("/api/v1/ai/chat", json={"message": "Can I afford ₹2,000?", "active_month": month_str})
        assert ai_q.status_code == 200
        assert "affordable" in ai_q.json()["assistant_message"]["content"].lower()

        ai_tx = client.post("/api/v1/ai/chat", json={"message": "Record an expense of ₹250 for food", "active_month": month_str})
        assert ai_tx.status_code == 200
        msg = ai_tx.json()["assistant_message"]
        assert msg["requires_confirmation"] is True
        assert msg["confirmation_status"] == "pending"

        conf = client.post(f"/api/v1/ai/confirm/{msg['id']}", json={"decision": "confirm"})
        assert conf.status_code == 200
        assert conf.json()["data_mutated"] is True

        dash2 = client.get(f"/api/v1/dashboard?month={month_str}")
        assert dash2.json()["snapshot"]["recorded_balance"] == "9150.00"

        # 4. Demo mode isolation: enabling demo must not erase or mix real records
        demo_on = client.post("/api/v1/demo/toggle", json={"enabled": True})
        assert demo_on.status_code == 200
        assert demo_on.json()["demo_mode_enabled"] is True

        demo_dash = client.get(f"/api/v1/dashboard?month={month_str}")
        assert demo_dash.status_code == 200
        assert demo_dash.json()["snapshot"]["monthly_income"] == "52000.00"

        demo_off = client.post("/api/v1/demo/toggle", json={"enabled": False})
        assert demo_off.status_code == 200
        real_dash = client.get(f"/api/v1/dashboard?month={month_str}")
        assert real_dash.json()["snapshot"]["recorded_balance"] == "9150.00"

        # 5. Reports & CSV export
        rep = client.get("/api/v1/reports?months=3")
        assert rep.status_code == 200
        assert len(rep.json()["monthly_series"]) == 3

        csv_resp = client.get("/api/v1/reports/export.csv")
        assert csv_resp.status_code == 200
        assert "Food & Dining" in csv_resp.text
    finally:
        app.dependency_overrides.clear()

