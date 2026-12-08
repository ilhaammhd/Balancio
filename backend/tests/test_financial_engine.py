from datetime import date, datetime, timezone
from decimal import Decimal

from app.schemas.finance import (
    BudgetOut,
    CommitmentOut,
    ProfileOut,
    SavingsContributionOut,
    SavingsGoalOut,
    TransactionOut,
)
from app.services.financial_engine import (
    advance_commitment_due_date,
    calculate_financial_snapshot,
    evaluate_affordability,
    generate_spending_and_investment_plan,
)


def _profile(**overrides) -> ProfileOut:
    defaults = dict(
        id="user-1",
        full_name="Test User",
        currency_code="INR",
        currency_symbol="₹",
        monthly_income_expected=Decimal("50000.00"),
        salary_day=1,
        next_payday=date(2026, 12, 16),
        starting_balance=Decimal("10000.00"),
        starting_balance_as_of=date(2026, 12, 1),
        monthly_savings_target=Decimal("5000.00"),
    )
    defaults.update(overrides)
    return ProfileOut(**defaults)


def _tx(
    tx_id: str,
    tx_type: str,
    amount: str,
    occurred_on: date,
    category: str = "General",
) -> TransactionOut:
    return TransactionOut(
        id=tx_id,
        type=tx_type,  # type: ignore[arg-type]
        amount=Decimal(amount),
        currency_code="INR",
        category_name=category,
        occurred_on=occurred_on,
        source="manual",
        created_at=datetime.now(timezone.utc),
    )


def test_safe_daily_spend_excludes_commitments_and_protected_savings() -> None:
    profile = _profile(starting_balance=Decimal("10000.00"), next_payday=date(2026, 12, 16))
    transactions = [
        _tx("t1", "income", "15000.00", date(2026, 12, 1), "Salary"),
        _tx("t2", "expense", "4550.00", date(2026, 12, 4), "Food & Dining"),
    ]
    commitments = [
        CommitmentOut(
            id="c1",
            title="Electricity Bill",
            amount=Decimal("2000.00"),
            currency_code="INR",
            category_name="Bills & Commitments",
            due_day=10,
            next_due_date=date(2026, 12, 10),
            frequency="monthly",
            status="upcoming",
            reserve_in_safe_spend=True,
        ),
        # Already paid commitment MUST NOT be reserved again
        CommitmentOut(
            id="c2",
            title="Internet",
            amount=Decimal("999.00"),
            currency_code="INR",
            category_name="Bills & Commitments",
            due_day=3,
            next_due_date=date(2026, 12, 3),
            frequency="monthly",
            status="paid",
            reserve_in_safe_spend=True,
        ),
    ]
    goals = [
        SavingsGoalOut(
            id="g1",
            name="Emergency Fund",
            target_amount=Decimal("50000.00"),
            current_amount=Decimal("3000.00"),
            currency_code="INR",
            is_protected=True,
            status="active",
        )
    ]
    contributions = [
        # Internal reserve reduces discretionary funds
        SavingsContributionOut(
            id="sc1",
            goal_id="g1",
            amount=Decimal("3000.00"),
            contributed_on=date(2026, 12, 2),
            allocation_type="reserve",
        ),
        # External transfer already reduced recorded balance via tx; must NOT double-count
        SavingsContributionOut(
            id="sc2",
            goal_id="g1",
            amount=Decimal("1000.00"),
            contributed_on=date(2026, 12, 2),
            allocation_type="external_transfer",
            transaction_id="t_ext",
        ),
    ]

    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=transactions,
        commitments=commitments,
        budgets=[],
        savings_goals=goals,
        savings_contributions=contributions,
        as_of_date=date(2026, 12, 6),
        period_month_str="2026-12",
    )

    # Recorded balance: 10000 + 15000 - 4550 = 20450.00
    assert snap.recorded_balance == Decimal("20450.00")
    assert snap.monthly_income == Decimal("15000.00")
    assert snap.total_expenses == Decimal("4550.00")
    assert snap.reserved_commitments == Decimal("2000.00")
    assert snap.protected_savings_reserved == Decimal("3000.00")
    # Discretionary: 20450 - 2000 - 3000 = 15450.00
    assert snap.discretionary_remaining == Decimal("15450.00")
    assert snap.days_until_payday == 10
    assert snap.daily_safe_to_spend == Decimal("1545.00")
    assert snap.is_deficit is False


def test_negative_and_zero_balances_handled_safely() -> None:
    profile = _profile(starting_balance=Decimal("1000.00"), next_payday=date(2026, 12, 6))
    commitments = [
        CommitmentOut(
            id="c1",
            title="Rent",
            amount=Decimal("5000.00"),
            currency_code="INR",
            category_name="Bills & Commitments",
            due_day=6,
            next_due_date=date(2026, 12, 6),
            frequency="monthly",
            status="upcoming",
            reserve_in_safe_spend=True,
        )
    ]

    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=[],
        commitments=commitments,
        budgets=[],
        savings_goals=[],
        savings_contributions=[],
        as_of_date=date(2026, 12, 6),
        period_month_str="2026-12",
    )

    assert snap.days_until_payday == 1
    assert snap.discretionary_remaining == Decimal("-4000.00")
    assert snap.daily_safe_to_spend == Decimal("0.00")
    assert snap.is_deficit is True
    assert snap.will_last_until_payday is False


def test_missing_payday_falls_back_to_month_end_and_budgets_track_overspend() -> None:
    profile = _profile(
        starting_balance=Decimal("0.00"),
        salary_day=None,
        next_payday=None,
    )
    transactions = [
        _tx("t1", "income", "20000.00", date(2026, 12, 1), "Salary"),
        _tx("t2", "expense", "2500.00", date(2026, 12, 4), "Food & Dining"),
        _tx("t3", "expense", "1800.00", date(2026, 12, 5), "Shopping"),
    ]
    budgets = [
        BudgetOut(
            id="b1",
            category_name="Food & Dining",
            period_month=date(2026, 12, 1),
            limit_amount=Decimal("2000.00"),
            currency_code="INR",
            alert_threshold_pct=Decimal("80.00"),
        ),
        BudgetOut(
            id="b2",
            category_name="Shopping",
            period_month=date(2026, 12, 1),
            limit_amount=Decimal("2000.00"),
            currency_code="INR",
            alert_threshold_pct=Decimal("80.00"),
        ),
    ]

    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=transactions,
        commitments=[],
        budgets=budgets,
        savings_goals=[],
        savings_contributions=[],
        as_of_date=date(2026, 12, 6),
        period_month_str="2026-12",
    )

    assert snap.effective_payday == date(2026, 12, 31)
    assert snap.days_until_payday == 25
    assert snap.weekly_expenses == Decimal("4300.00")

    food_status = next(b for b in snap.budget_statuses if b.category_name == "Food & Dining")
    shop_status = next(b for b in snap.budget_statuses if b.category_name == "Shopping")
    assert food_status.status == "exceeded"
    assert food_status.remaining_amount == Decimal("-500.00")
    assert shop_status.status == "warning"
    assert shop_status.utilization_pct == Decimal("90.00")


def test_affordability_and_commitment_date_advancement() -> None:
    profile = _profile(starting_balance=Decimal("5000.00"), next_payday=date(2026, 12, 16))
    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=[],
        commitments=[],
        budgets=[],
        savings_goals=[],
        savings_contributions=[],
        as_of_date=date(2026, 12, 6),
        period_month_str="2026-12",
    )

    can_buy = evaluate_affordability(snap, Decimal("2000.00"))
    cannot_buy = evaluate_affordability(snap, Decimal("6000.00"))
    assert can_buy["affordable"] is True
    assert can_buy["discretionary_after"] == "3000.00"
    assert cannot_buy["affordable"] is False

    # Feb clamping when due_day=31
    next_feb = advance_commitment_due_date(date(2026, 1, 31), 31, "monthly")
    assert next_feb == date(2026, 2, 28)


def test_today_average_monthly_spending_and_deductions() -> None:
    profile = _profile(starting_balance=Decimal("5000.00"))
    transactions = [
        _tx("t1", "income", "40000.00", date(2026, 12, 1), "Salary"),
        # Month 1 (Nov): 3000 expense
        _tx("t2", "expense", "3000.00", date(2026, 11, 15), "Food"),
        # Month 2 (Dec): 1200 expense + 800 deduction today (Dec 6)
        _tx("t3", "expense", "1200.00", date(2026, 12, 6), "Shopping"),
        _tx("t4", "deduction", "800.00", date(2026, 12, 6), "Bank Charges"),
    ]

    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=transactions,
        commitments=[],
        budgets=[],
        savings_goals=[],
        savings_contributions=[],
        as_of_date=date(2026, 12, 6),
        period_month_str="2026-12",
    )

    # Available Balance: 5000 + 40000 - (1200 + 800) = 43000 (Nov tx is before Dec 1 cutoff)
    assert snap.available_balance == Decimal("43000.00")
    assert snap.today_spending == Decimal("2000.00")
    assert snap.total_expenses == Decimal("2000.00")
    assert snap.monthly_deductions == Decimal("800.00")
    # Average monthly spending across 2 active months (Nov: 3000, Dec: 2000) => 5000 / 2 = 2500.00
    assert snap.active_spending_months == 2
    assert snap.average_monthly_spending == Decimal("2500.00")
    assert snap.monthly_net_savings == Decimal("38000.00")
    assert len(snap.monthly_cashflow_series) == 6


def test_default_monthly_savings_benchmark_is_ten_percent() -> None:
    profile = _profile(
        starting_balance=Decimal("10000.00"),
        monthly_income_expected=Decimal("50000.00"),
        monthly_savings_target=None,
    )
    transactions = [
        _tx("t1", "income", "50000.00", date(2026, 12, 1), "Salary"),
    ]
    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=transactions,
        commitments=[],
        budgets=[],
        savings_goals=[],
        savings_contributions=[],
        as_of_date=date(2026, 12, 6),
        period_month_str="2026-12",
    )
    plan = generate_spending_and_investment_plan(
        profile=profile,
        snapshot=snap,
        transactions=transactions,
        commitments=[],
        budgets=[],
    )
    assert plan.invest_pct == Decimal("10.00")
    assert plan.invest_recommended == Decimal("5000.00")
    assert plan.needs_pct == Decimal("60.00")
    assert plan.wants_pct == Decimal("30.00")


