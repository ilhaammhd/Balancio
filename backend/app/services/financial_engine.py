from __future__ import annotations

import calendar
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable, Optional

from app.schemas.finance import (
    AccountantInsight,
    BudgetOut,
    BudgetStatusItem,
    CategorySpendItem,
    CommitmentOut,
    FinancialSnapshot,
    ProfileOut,
    SavingsContributionOut,
    SavingsGoalOut,
    TransactionOut,
)

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")
HUNDRED = Decimal("100.00")


def q2(value: Decimal | int | float | str | None) -> Decimal:
    """Safely convert any numeric input into a 2-decimal Decimal."""
    if value is None:
        return ZERO
    try:
        dec = value if isinstance(value, Decimal) else Decimal(str(value))
        if not dec.is_finite():
            return ZERO
        return dec.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
    except Exception:
        return ZERO


def resolve_effective_payday(
    as_of_date: date,
    next_payday: Optional[date],
    salary_day: Optional[int],
) -> tuple[date, bool]:
    """
    Determine the next payday date and whether a configured payday is overdue.

    If `next_payday` is missing, falls back to `salary_day` in the current/next month,
    or the final day of `as_of_date`'s calendar month.
    """
    if next_payday is not None:
        return next_payday, next_payday < as_of_date

    if salary_day is not None:
        last_day_cur = calendar.monthrange(as_of_date.year, as_of_date.month)[1]
        clamped_cur = min(max(salary_day, 1), last_day_cur)
        candidate = date(as_of_date.year, as_of_date.month, clamped_cur)
        if candidate >= as_of_date:
            return candidate, False

        next_year = as_of_date.year + (1 if as_of_date.month == 12 else 0)
        next_month = 1 if as_of_date.month == 12 else as_of_date.month + 1
        last_day_next = calendar.monthrange(next_year, next_month)[1]
        clamped_next = min(max(salary_day, 1), last_day_next)
        return date(next_year, next_month, clamped_next), False

    last_day = calendar.monthrange(as_of_date.year, as_of_date.month)[1]
    return date(as_of_date.year, as_of_date.month, last_day), False


def parse_period_month(month_str: Optional[str], fallback: date) -> tuple[date, date, str]:
    """Return (month_start, month_end, 'YYYY-MM') for a period string."""
    if month_str:
        try:
            year_s, mon_s = month_str.split("-")
            year_i, mon_i = int(year_s), int(mon_s)
            if 1 <= mon_i <= 12:
                last_day = calendar.monthrange(year_i, mon_i)[1]
                return date(year_i, mon_i, 1), date(year_i, mon_i, last_day), f"{year_i:04d}-{mon_i:02d}"
        except ValueError:
            pass

    last_day = calendar.monthrange(fallback.year, fallback.month)[1]
    return (
        date(fallback.year, fallback.month, 1),
        date(fallback.year, fallback.month, last_day),
        f"{fallback.year:04d}-{fallback.month:02d}",
    )


def advance_commitment_due_date(current_due: date, due_day: int, frequency: str) -> date:
    """Compute the next scheduled due date when a recurring commitment is paid."""
    if frequency == "weekly":
        return current_due + timedelta(days=7)
    if frequency == "quarterly":
        month = current_due.month + 3
        year = current_due.year + (month - 1) // 12
        month = ((month - 1) % 12) + 1
        max_day = calendar.monthrange(year, month)[1]
        return date(year, month, min(max(due_day, 1), max_day))
    if frequency == "yearly":
        year = current_due.year + 1
        max_day = calendar.monthrange(year, current_due.month)[1]
        return date(year, current_due.month, min(max(due_day, 1), max_day))
    # Default: monthly
    month = current_due.month + 1
    year = current_due.year + (1 if month > 12 else 0)
    month = 1 if month > 12 else month
    max_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(max(due_day, 1), max_day))


def calculate_financial_snapshot(
    *,
    profile: ProfileOut,
    transactions: Iterable[TransactionOut],
    commitments: Iterable[CommitmentOut],
    budgets: Iterable[BudgetOut],
    savings_goals: Iterable[SavingsGoalOut],
    savings_contributions: Iterable[SavingsContributionOut],
    as_of_date: Optional[date] = None,
    period_month_str: Optional[str] = None,
) -> FinancialSnapshot:
    """
    Deterministic financial engine using exact Decimal arithmetic.

    Guarantees:
    - Never double-counts paid commitments (only `upcoming` + `reserve_in_safe_spend` are reserved).
    - Never double-counts external savings transfers (which already reduce recorded balance via linked tx).
    - Only internal `reserve` contributions on protected active goals reduce discretionary funds.
    - Safely handles zero, negative, missing, or inconsistent inputs.
    """
    today = as_of_date or date.today()
    month_start, month_end, resolved_month_str = parse_period_month(period_month_str, today)
    tx_list = list(transactions)
    commitment_list = list(commitments)
    budget_list = list(budgets)
    goal_list = list(savings_goals)
    contrib_list = list(savings_contributions)

    starting_balance = q2(profile.starting_balance)
    cutoff = profile.starting_balance_as_of

    # 1. Actual Recorded Balance (all real cash movements since starting_balance_as_of)
    total_inflows = ZERO
    total_outflows = ZERO
    total_all_outflows = ZERO
    active_outflow_months: set[str] = set()
    monthly_income = ZERO
    monthly_expenses = ZERO
    monthly_deductions = ZERO
    today_spending = ZERO
    weekly_expenses = ZERO
    week_start = today - timedelta(days=6)
    category_totals: dict[str, Decimal] = {}
    monthly_income_map: dict[str, Decimal] = {}
    monthly_outflow_map: dict[str, Decimal] = {}

    for tx in tx_list:
        amt = q2(tx.amount)
        if amt <= ZERO:
            continue

        is_outflow = tx.type in ("expense", "deduction")
        mk = tx.occurred_on.strftime("%Y-%m")

        if tx.type == "income":
            monthly_income_map[mk] = q2(monthly_income_map.get(mk, ZERO) + amt)
        elif is_outflow:
            total_all_outflows = q2(total_all_outflows + amt)
            active_outflow_months.add(mk)
            monthly_outflow_map[mk] = q2(monthly_outflow_map.get(mk, ZERO) + amt)

        if cutoff is None or tx.occurred_on >= cutoff:
            if tx.type == "income":
                total_inflows += amt
            elif is_outflow:
                total_outflows += amt

        if month_start <= tx.occurred_on <= month_end:
            if tx.type == "income":
                monthly_income += amt
            elif is_outflow:
                monthly_expenses += amt
                if tx.type == "deduction":
                    monthly_deductions = q2(monthly_deductions + amt)
                cat_key = tx.category_name.strip() or "Other"
                category_totals[cat_key] = q2(category_totals.get(cat_key, ZERO) + amt)

        if is_outflow and tx.occurred_on == today:
            today_spending = q2(today_spending + amt)

        if is_outflow and week_start <= tx.occurred_on <= today:
            weekly_expenses += amt

    recorded_balance = q2(starting_balance + total_inflows - total_outflows)
    active_spending_months = len(active_outflow_months)
    average_monthly_spending = (
        (total_all_outflows / Decimal(active_spending_months)).quantize(
            TWO_PLACES, rounding=ROUND_HALF_UP
        )
        if active_spending_months > 0
        else ZERO
    )
    monthly_net_savings = q2(monthly_income - monthly_expenses)

    # 2. Payday countdown
    effective_payday, payday_overdue = resolve_effective_payday(
        as_of_date=today,
        next_payday=profile.next_payday,
        salary_day=profile.salary_day,
    )
    raw_days = (effective_payday - today).days
    days_until_payday = max(1, raw_days)

    # 3. Reserved Unpaid Commitments due on or before effective_payday (or end of selected period)
    reservation_horizon = max(effective_payday, today)
    reserved_commitments = ZERO
    for c in commitment_list:
        if c.status == "upcoming" and c.reserve_in_safe_spend and c.next_due_date <= reservation_horizon:
            reserved_commitments = q2(reserved_commitments + max(ZERO, q2(c.amount)))

    # 4. Protected Savings Reserves (avoid double counting external transfers)
    protected_goal_ids = {
        g.id for g in goal_list if g.is_protected and g.status in ("active", "completed")
    }
    protected_savings_reserved = ZERO
    monthly_savings_contributed = ZERO

    for sc in contrib_list:
        amt = max(ZERO, q2(sc.amount))
        if month_start <= sc.contributed_on <= month_end:
            monthly_savings_contributed = q2(monthly_savings_contributed + amt)

        if (
            sc.allocation_type == "reserve"
            and sc.goal_id in protected_goal_ids
            and (cutoff is None or sc.contributed_on >= cutoff)
        ):
            protected_savings_reserved = q2(protected_savings_reserved + amt)

    total_savings_accumulated = ZERO
    savings_target_total = ZERO
    for g in goal_list:
        if g.status != "paused":
            total_savings_accumulated = q2(total_savings_accumulated + max(ZERO, q2(g.current_amount)))
            savings_target_total = q2(savings_target_total + max(ZERO, q2(g.target_amount)))

    # 5. Discretionary Remaining & Daily Safe-to-Spend
    discretionary_remaining = q2(
        recorded_balance - reserved_commitments - protected_savings_reserved
    )
    is_deficit = discretionary_remaining < ZERO

    if discretionary_remaining > ZERO:
        daily_safe_to_spend = (discretionary_remaining / Decimal(days_until_payday)).quantize(
            TWO_PLACES, rounding=ROUND_HALF_UP
        )
    else:
        daily_safe_to_spend = ZERO

    # Check if current pace lasts until payday
    days_elapsed_in_month = max(1, min(today.day, (month_end - month_start).days + 1))
    avg_daily_burn = (
        (monthly_expenses / Decimal(days_elapsed_in_month)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        if monthly_expenses > ZERO
        else ZERO
    )
    will_last_until_payday = (
        not is_deficit
        and (avg_daily_burn == ZERO or daily_safe_to_spend >= (avg_daily_burn * Decimal("0.50")))
    )

    # 6. Category Breakdown (sorted largest first)
    category_breakdown: list[CategorySpendItem] = []
    if monthly_expenses > ZERO:
        for cat_name, cat_amt in sorted(
            category_totals.items(), key=lambda item: item[1], reverse=True
        ):
            share = ((cat_amt / monthly_expenses) * HUNDRED).quantize(
                TWO_PLACES, rounding=ROUND_HALF_UP
            )
            category_breakdown.append(
                CategorySpendItem(
                    category_name=cat_name,
                    amount=q2(cat_amt),
                    share_pct=share,
                )
            )

    # 7. Budget Statuses for selected period_month
    budget_statuses: list[BudgetStatusItem] = []
    monthly_budget_limit_total = ZERO
    monthly_budget_spent_total = ZERO

    for b in budget_list:
        if b.period_month.year != month_start.year or b.period_month.month != month_start.month:
            continue
        limit_amt = max(ZERO, q2(b.limit_amount))
        # Match category case-insensitively
        spent_amt = ZERO
        for cat_key, cat_val in category_totals.items():
            if cat_key.lower() == b.category_name.strip().lower():
                spent_amt = q2(spent_amt + cat_val)

        remaining_amt = q2(limit_amt - spent_amt)
        if limit_amt > ZERO:
            util_pct = ((spent_amt / limit_amt) * HUNDRED).quantize(
                TWO_PLACES, rounding=ROUND_HALF_UP
            )
        else:
            util_pct = HUNDRED if spent_amt > ZERO else ZERO

        threshold = q2(b.alert_threshold_pct) if b.alert_threshold_pct else Decimal("80.00")
        if spent_amt > limit_amt and (limit_amt > ZERO or spent_amt > ZERO):
            b_status = "exceeded"
        elif util_pct >= threshold and spent_amt > ZERO:
            b_status = "warning"
        else:
            b_status = "ok"

        monthly_budget_limit_total = q2(monthly_budget_limit_total + limit_amt)
        monthly_budget_spent_total = q2(monthly_budget_spent_total + spent_amt)
        budget_statuses.append(
            BudgetStatusItem(
                budget_id=b.id,
                category_name=b.category_name,
                limit_amount=limit_amt,
                spent_amount=spent_amt,
                remaining_amount=remaining_amt,
                utilization_pct=util_pct,
                alert_threshold_pct=threshold,
                status=b_status,
            )
        )

    # 8. Savings Rate
    if monthly_income > ZERO:
        net_saved = max(ZERO, q2(monthly_income - monthly_expenses))
        savings_basis = max(monthly_savings_contributed, net_saved)
        savings_rate_pct = min(
            HUNDRED,
            ((savings_basis / monthly_income) * HUNDRED).quantize(
                TWO_PLACES, rounding=ROUND_HALF_UP
            ),
        )
    else:
        savings_rate_pct = ZERO

    # 9. Balance Sparkline (last 14 days cumulative balance trajectory)
    sparkline: list[dict[str, str | float]] = []
    running_start = today - timedelta(days=13)
    base_before_window = starting_balance
    daily_deltas: dict[date, Decimal] = {}

    for tx in tx_list:
        if cutoff is not None and tx.occurred_on < cutoff:
            continue
        signed = q2(tx.amount) if tx.type == "income" else -q2(tx.amount)
        if tx.occurred_on < running_start:
            base_before_window = q2(base_before_window + signed)
        elif tx.occurred_on <= today:
            daily_deltas[tx.occurred_on] = q2(daily_deltas.get(tx.occurred_on, ZERO) + signed)

    running = base_before_window
    for offset in range(14):
        day = running_start + timedelta(days=offset)
        running = q2(running + daily_deltas.get(day, ZERO))
        sparkline.append({"date": day.strftime("%d %b"), "balance": float(running)})

    # 9b. Monthly Income vs Expenses Series (last 6 months up to selected month)
    monthly_cashflow_series: list[dict[str, str | float]] = []
    for offset in range(-5, 1):
        total_m = (month_start.year * 12 + (month_start.month - 1)) + offset
        yr = total_m // 12
        mo = (total_m % 12) + 1
        mk = f"{yr:04d}-{mo:02d}"
        lbl = date(yr, mo, 1).strftime("%b %y")
        monthly_cashflow_series.append(
            {
                "month": lbl,
                "income": float(monthly_income_map.get(mk, ZERO)),
                "expenses": float(monthly_outflow_map.get(mk, ZERO)),
            }
        )

    # 10. Deterministic Accountant Insights (never fabricated)
    sym = profile.currency_symbol or "₹"
    insights: list[AccountantInsight] = []

    if is_deficit:
        insights.append(
            AccountantInsight(
                level="critical",
                title="Commitments & reserves exceed available balance",
                detail=(
                    f"After reserving {sym}{reserved_commitments:,.2f} for upcoming bills and "
                    f"{sym}{protected_savings_reserved:,.2f} for protected savings, discretionary funds "
                    f"are {sym}{discretionary_remaining:,.2f}. Pause optional spending until payday."
                ),
            )
        )
    elif payday_overdue:
        insights.append(
            AccountantInsight(
                level="warning",
                title="Payday date has passed",
                detail=(
                    f"Your configured payday ({effective_payday.isoformat()}) has passed. "
                    f"Record your salary or update your next payday in My Finances for an accurate daily allowance."
                ),
            )
        )
    elif recorded_balance > ZERO or monthly_income > ZERO:
        insights.append(
            AccountantInsight(
                level="positive",
                title=f"Safe daily allowance: {sym}{daily_safe_to_spend:,.2f}/day",
                detail=(
                    f"You have {sym}{discretionary_remaining:,.2f} in discretionary funds across "
                    f"{days_until_payday} day(s) until {effective_payday.strftime('%d %b %Y')}."
                ),
            )
        )

    exceeded_budgets = [b for b in budget_statuses if b.status == "exceeded"]
    warning_budgets = [b for b in budget_statuses if b.status == "warning"]
    if exceeded_budgets:
        names = ", ".join(b.category_name for b in exceeded_budgets[:3])
        insights.append(
            AccountantInsight(
                level="critical",
                title=f"Budget exceeded in {len(exceeded_budgets)} categor{'y' if len(exceeded_budgets) == 1 else 'ies'}",
                detail=f"{names} exceeded monthly spending limits. Trim discretionary spend here first.",
            )
        )
    elif warning_budgets:
        names = ", ".join(b.category_name for b in warning_budgets[:3])
        insights.append(
            AccountantInsight(
                level="warning",
                title="Approaching monthly budget limit",
                detail=f"{names} reached your alert threshold. Keep remaining spending disciplined.",
            )
        )

    if profile.monthly_savings_target and profile.monthly_savings_target > ZERO:
        target = q2(profile.monthly_savings_target)
        if monthly_savings_contributed >= target:
            insights.append(
                AccountantInsight(
                    level="positive",
                    title="Monthly savings target met",
                    detail=f"You contributed {sym}{monthly_savings_contributed:,.2f} against your {sym}{target:,.2f} monthly target.",
                )
            )
        else:
            gap = q2(target - monthly_savings_contributed)
            insights.append(
                AccountantInsight(
                    level="info",
                    title=f"{sym}{gap:,.2f} left for this month's savings goal",
                    detail=f"Contributed {sym}{monthly_savings_contributed:,.2f} of {sym}{target:,.2f} planned this month.",
                )
            )

    return FinancialSnapshot(
        as_of_date=today,
        period_month=resolved_month_str,
        currency_code=profile.currency_code,
        currency_symbol=sym,
        starting_balance=starting_balance,
        recorded_balance=recorded_balance,
        available_balance=recorded_balance,
        monthly_income=q2(monthly_income),
        total_expenses=q2(monthly_expenses),
        monthly_deductions=monthly_deductions,
        today_spending=today_spending,
        average_monthly_spending=average_monthly_spending,
        active_spending_months=active_spending_months,
        monthly_net_savings=monthly_net_savings,
        weekly_expenses=q2(weekly_expenses),
        reserved_commitments=reserved_commitments,
        protected_savings_reserved=protected_savings_reserved,
        total_savings_accumulated=total_savings_accumulated,
        savings_target_total=savings_target_total,
        monthly_savings_contributed=monthly_savings_contributed,
        discretionary_remaining=discretionary_remaining,
        effective_payday=effective_payday,
        days_until_payday=days_until_payday,
        payday_overdue=payday_overdue,
        daily_safe_to_spend=daily_safe_to_spend,
        is_deficit=is_deficit,
        will_last_until_payday=will_last_until_payday,
        savings_rate_pct=savings_rate_pct,
        monthly_budget_limit_total=monthly_budget_limit_total,
        monthly_budget_spent_total=monthly_budget_spent_total,
        category_breakdown=category_breakdown,
        budget_statuses=budget_statuses,
        insights=insights,
        balance_sparkline=sparkline,
        monthly_cashflow_series=monthly_cashflow_series,
    )


def evaluate_affordability(snapshot: FinancialSnapshot, purchase_amount: Decimal) -> dict:
    """Deterministically evaluate whether a hypothetical purchase is safe before payday."""
    amt = max(ZERO, q2(purchase_amount))
    sym = snapshot.currency_symbol
    after_purchase = q2(snapshot.discretionary_remaining - amt)
    days = max(1, snapshot.days_until_payday)
    new_daily = (
        (after_purchase / Decimal(days)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        if after_purchase > ZERO
        else ZERO
    )
    affordable = after_purchase >= ZERO
    if not affordable:
        shortfall = abs(after_purchase)
        verdict = (
            f"Not recommended right now. A {sym}{amt:,.2f} purchase leaves a {sym}{shortfall:,.2f} "
            f"shortfall against your reserved commitments ({sym}{snapshot.reserved_commitments:,.2f}) "
            f"and protected savings ({sym}{snapshot.protected_savings_reserved:,.2f})."
        )
    elif new_daily < (snapshot.daily_safe_to_spend * Decimal("0.50")) and snapshot.daily_safe_to_spend > ZERO:
        verdict = (
            f"Technically affordable, but tight. After {sym}{amt:,.2f}, your discretionary buffer drops "
            f"from {sym}{snapshot.discretionary_remaining:,.2f} to {sym}{after_purchase:,.2f}, reducing "
            f"your daily safe spend to {sym}{new_daily:,.2f}/day for the next {days} day(s)."
        )
    else:
        verdict = (
            f"Yes, affordable within your discretionary funds. Remaining discretionary money becomes "
            f"{sym}{after_purchase:,.2f} ({sym}{new_daily:,.2f}/day across {days} day(s) until payday)."
        )

    return {
        "purchase_amount": str(amt),
        "affordable": affordable,
        "discretionary_before": str(snapshot.discretionary_remaining),
        "discretionary_after": str(after_purchase),
        "daily_safe_spend_before": str(snapshot.daily_safe_to_spend),
        "daily_safe_spend_after": str(new_daily),
        "days_until_payday": days,
        "verdict": verdict,
    }

