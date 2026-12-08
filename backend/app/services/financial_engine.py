from __future__ import annotations

import calendar
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable, Literal, Optional

from app.schemas.finance import (
    AccountantInsight,
    BudgetOut,
    BudgetStatusItem,
    CategorySpendItem,
    CommitmentOut,
    FinancialSnapshot,
    InvestmentBucketRecommendation,
    ProfileOut,
    RecommendedCategoryLimit,
    SavingsContributionOut,
    SavingsGoalOut,
    SmartFinancialPlanResponse,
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
    elif monthly_income > ZERO:
        ten_pct_target = q2(monthly_income * Decimal("0.10"))
        actual_saved = max(monthly_savings_contributed, max(ZERO, monthly_net_savings))
        if actual_saved >= ten_pct_target:
            insights.append(
                AccountantInsight(
                    level="positive",
                    title=f"On track for 10% monthly savings ({sym}{ten_pct_target:,.2f})",
                    detail=f"Net monthly savings ({sym}{actual_saved:,.2f}, {savings_rate_pct}%) meets the 10% monthly benchmark.",
                )
            )
        else:
            gap = q2(ten_pct_target - actual_saved)
            insights.append(
                AccountantInsight(
                    level="warning",
                    title=f"Below 10% monthly savings target by {sym}{gap:,.2f}",
                    detail=f"Aim to keep at least 10% ({sym}{ten_pct_target:,.2f}/mo) of your {sym}{monthly_income:,.2f} monthly income saved.",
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


_ESSENTIAL_CATEGORY_KEYWORDS = (
    "rent",
    "bill",
    "commitment",
    "grocer",
    "health",
    "medic",
    "transport",
    "travel",
    "commute",
    "fuel",
    "loan",
    "emi",
    "tax",
    "utility",
    "electric",
)


def _classify_category_tier(category_name: str) -> Literal["essential", "discretionary"]:
    lower = category_name.strip().lower()
    if any(k in lower for k in _ESSENTIAL_CATEGORY_KEYWORDS):
        return "essential"
    return "discretionary"


def _round_clean_limit(val: Decimal) -> Decimal:
    """Round limits >= 500 to clean 50-unit steps while keeping exact 2-decimal precision."""
    amt = max(ZERO, q2(val))
    if amt >= Decimal("500.00"):
        step = Decimal("50.00")
        return q2((amt / step).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * step)
    return amt


def _monthly_commitment_equivalent(c: CommitmentOut) -> Decimal:
    amt = max(ZERO, q2(c.amount))
    if c.status == "paused":
        return ZERO
    if c.frequency == "weekly":
        return q2(amt * Decimal("4.33"))
    if c.frequency == "quarterly":
        return q2(amt / Decimal("3"))
    if c.frequency == "yearly":
        return q2(amt / Decimal("12"))
    if c.frequency == "one_time":
        return amt if c.status == "upcoming" else ZERO
    return amt


def generate_spending_and_investment_plan(
    *,
    profile: ProfileOut,
    snapshot: FinancialSnapshot,
    transactions: Iterable[TransactionOut],
    commitments: Iterable[CommitmentOut],
    budgets: Iterable[BudgetOut],
) -> SmartFinancialPlanResponse:
    """
    Deterministically analyze recorded income, category spending habits, fixed commitments,
    and emergency savings coverage to recommend monthly category spending limits and a
    3-bucket spending + investment blueprint.
    """
    from typing import Literal as _Literal  # local alias safety

    _ = _Literal
    sym = snapshot.currency_symbol or "₹"
    tx_list = list(transactions)
    commitment_list = list(commitments)
    budget_list = list(budgets)

    month_start, month_end, resolved_month = parse_period_month(
        snapshot.period_month, snapshot.as_of_date
    )

    # 1. Historical income & category outflow analysis
    income_months: dict[str, Decimal] = {}
    outflow_months: set[str] = set()
    hist_cat_totals: dict[str, Decimal] = {}
    cur_cat_totals: dict[str, Decimal] = {}

    for tx in tx_list:
        amt = q2(tx.amount)
        if amt <= ZERO:
            continue
        mk = tx.occurred_on.strftime("%Y-%m")
        if tx.type == "income":
            income_months[mk] = q2(income_months.get(mk, ZERO) + amt)
        elif tx.type in ("expense", "deduction"):
            outflow_months.add(mk)
            cname = tx.category_name.strip() or "Other"
            hist_cat_totals[cname] = q2(hist_cat_totals.get(cname, ZERO) + amt)
            if month_start <= tx.occurred_on <= month_end:
                cur_cat_totals[cname] = q2(cur_cat_totals.get(cname, ZERO) + amt)

    avg_hist_income = (
        q2(sum(income_months.values(), ZERO) / Decimal(len(income_months)))
        if income_months
        else ZERO
    )
    num_outflow_months = max(1, len(outflow_months))

    if snapshot.monthly_income > ZERO:
        income_basis = snapshot.monthly_income
        income_source = "recorded_monthly_income"
    elif profile.monthly_income_expected and q2(profile.monthly_income_expected) > ZERO:
        income_basis = q2(profile.monthly_income_expected)
        income_source = "expected_monthly_salary"
    elif avg_hist_income > ZERO:
        income_basis = avg_hist_income
        income_source = "historical_average_income"
    elif snapshot.available_balance > ZERO:
        income_basis = snapshot.available_balance
        income_source = "available_balance_pool"
    else:
        income_basis = ZERO
        income_source = "no_income_recorded_yet"

    # 2. Fixed obligations by category & total
    fixed_by_cat: dict[str, Decimal] = {}
    fixed_commitments_monthly = ZERO
    for c in commitment_list:
        eq = _monthly_commitment_equivalent(c)
        if eq > ZERO:
            cname = c.category_name.strip() or "Bills & Commitments"
            fixed_by_cat[cname] = q2(fixed_by_cat.get(cname, ZERO) + eq)
            fixed_commitments_monthly = q2(fixed_commitments_monthly + eq)

    # 3. Needs / Wants / Savings & Investment Split (60 / 30 / 10 — 10% monthly savings default)
    if income_basis > ZERO:
        explicit_target = q2(profile.monthly_savings_target or ZERO)
        base_invest = (
            explicit_target
            if explicit_target > ZERO
            else q2(income_basis * Decimal("0.10"))
        )

        min_needs_floor = max(fixed_commitments_monthly, q2(income_basis * Decimal("0.60")))
        if min_needs_floor >= income_basis:
            needs_recommended = income_basis
            invest_recommended = ZERO
            wants_recommended = ZERO
        else:
            needs_recommended = min(min_needs_floor, q2(income_basis * Decimal("0.75")))
            if fixed_commitments_monthly > needs_recommended:
                needs_recommended = min(income_basis, fixed_commitments_monthly)
            remaining_after_needs = max(ZERO, q2(income_basis - needs_recommended))
            invest_recommended = min(base_invest, q2(remaining_after_needs * Decimal("0.65")))
            if remaining_after_needs >= base_invest and q2(remaining_after_needs - base_invest) >= q2(
                income_basis * Decimal("0.10")
            ):
                invest_recommended = base_invest
            wants_recommended = max(
                ZERO, q2(income_basis - needs_recommended - invest_recommended)
            )

        needs_pct = q2((needs_recommended / income_basis) * HUNDRED)
        wants_pct = q2((wants_recommended / income_basis) * HUNDRED)
        invest_pct = q2((invest_recommended / income_basis) * HUNDRED)
    else:
        needs_recommended = fixed_commitments_monthly
        wants_recommended = ZERO
        invest_recommended = ZERO
        needs_pct = ZERO
        wants_pct = ZERO
        invest_pct = ZERO

    spendable_pool = q2(needs_recommended + wants_recommended)
    days_left = max(1, snapshot.days_until_payday)
    recommended_daily_discretionary = (
        q2(wants_recommended / Decimal(30)) if wants_recommended > ZERO else ZERO
    )

    # 4. Existing budgets lookup for selected month
    existing_budget_map: dict[str, Decimal] = {}
    for b in budget_list:
        if b.period_month.year == month_start.year and b.period_month.month == month_start.month:
            existing_budget_map[b.category_name.strip().lower()] = q2(b.limit_amount)

    # 5. Category-level recommended spending limits
    candidate_cats: list[str] = []
    for cname in list(fixed_by_cat.keys()) + list(hist_cat_totals.keys()) + list(cur_cat_totals.keys()):
        if not any(cname.lower() == x.lower() for x in candidate_cats):
            candidate_cats.append(cname)

    # If user has income but few/no expense categories yet, seed core planning categories
    default_benchmarks: list[tuple[str, Decimal]] = [
        ("Bills", Decimal("0.25")),
        ("Food", Decimal("0.15")),
        ("Travel", Decimal("0.08")),
        ("Shopping", Decimal("0.10")),
        ("Healthcare", Decimal("0.05")),
        ("Subscriptions", Decimal("0.04")),
    ]
    if income_basis > ZERO and len(candidate_cats) < 4:
        for def_cat, _ in default_benchmarks:
            if not any(def_cat.lower() in x.lower() or x.lower() in def_cat.lower() for x in candidate_cats):
                candidate_cats.append(def_cat)
            if len(candidate_cats) >= 5:
                break

    benchmark_weight_map = {k.lower(): w for k, w in default_benchmarks}

    raw_recs: list[tuple[str, str, Decimal, Decimal, Decimal]] = []
    for cname in candidate_cats:
        tier = _classify_category_tier(cname)
        cur_spent = cur_cat_totals.get(cname, ZERO)
        hist_avg = (
            q2(hist_cat_totals[cname] / Decimal(num_outflow_months))
            if cname in hist_cat_totals
            else ZERO
        )
        fixed_floor = fixed_by_cat.get(cname, ZERO)

        if income_basis > ZERO:
            bench_w = benchmark_weight_map.get(
                cname.lower(),
                Decimal("0.14") if tier == "essential" else Decimal("0.08"),
            )
            benchmark_amt = q2(income_basis * bench_w)
            if hist_avg > ZERO:
                if tier == "discretionary" and hist_avg > benchmark_amt:
                    # Trim overspent discretionary habit by 15% toward benchmark
                    target_amt = max(benchmark_amt, q2(hist_avg * Decimal("0.85")))
                elif tier == "essential":
                    target_amt = max(fixed_floor, hist_avg)
                else:
                    target_amt = max(hist_avg, q2(benchmark_amt * Decimal("0.75")))
            else:
                target_amt = max(fixed_floor, benchmark_amt)
        else:
            # No income recorded yet: base cap on 90% of discretionary average or 100% of essential average
            basis_avg = max(cur_spent, hist_avg, fixed_floor)
            target_amt = (
                q2(basis_avg * Decimal("0.85"))
                if tier == "discretionary" and basis_avg > ZERO
                else basis_avg
            )

        raw_recs.append((cname, tier, cur_spent, hist_avg, max(fixed_floor, target_amt)))

    # Scale variable category limits so total recommended limits never exceed spendable_pool
    if spendable_pool > ZERO and raw_recs:
        fixed_sum = sum((fixed_by_cat.get(c, ZERO) for c, *_ in raw_recs), ZERO)
        variable_sum = sum(
            (max(ZERO, t - fixed_by_cat.get(c, ZERO)) for c, _, _, _, t in raw_recs),
            ZERO,
        )
        available_for_variable = max(ZERO, q2(spendable_pool - fixed_sum))
        scale = (
            (available_for_variable / variable_sum)
            if variable_sum > available_for_variable and variable_sum > ZERO
            else Decimal("1.00")
        )
    else:
        scale = Decimal("1.00")

    category_recommendations: list[RecommendedCategoryLimit] = []
    for cname, tier, cur_spent, hist_avg, target_amt in raw_recs:
        fixed_floor = fixed_by_cat.get(cname, ZERO)
        scaled_var = q2(max(ZERO, target_amt - fixed_floor) * scale)
        rec_limit = max(fixed_floor, _round_clean_limit(fixed_floor + scaled_var))
        if rec_limit <= ZERO:
            continue

        existing_lim = existing_budget_map.get(cname.lower())
        share_pct = (
            q2((rec_limit / income_basis) * HUNDRED)
            if income_basis > ZERO
            else (
                q2((rec_limit / snapshot.total_expenses) * HUNDRED)
                if snapshot.total_expenses > ZERO
                else ZERO
            )
        )

        ref_spend = max(cur_spent, hist_avg)
        if ref_spend > rec_limit and rec_limit > ZERO:
            action: Literal["trim", "maintain", "set_cap"] = "trim"
            diff = q2(ref_spend - rec_limit)
            rationale = (
                f"Spend ({sym}{ref_spend:,.2f}) is above ideal share; trim ~{sym}{diff:,.2f}/mo "
                f"to protect your {invest_pct}% savings & investment pool."
            )
        elif existing_lim is not None:
            action = "maintain"
            rationale = (
                f"Healthy {tier} cap ({share_pct}% of income). Current month spent: {sym}{cur_spent:,.2f}."
            )
        else:
            action = "set_cap"
            if fixed_floor > ZERO:
                rationale = f"Covers {sym}{fixed_floor:,.2f} in recurring commitments plus buffer."
            else:
                rationale = f"Recommended {tier} monthly guardrail ({share_pct}% of income)."

        category_recommendations.append(
            RecommendedCategoryLimit(
                category_name=cname,
                tier=tier,  # type: ignore[arg-type]
                current_month_spent=cur_spent,
                historical_monthly_avg=hist_avg,
                existing_limit=existing_lim,
                recommended_limit=rec_limit,
                recommended_share_pct=share_pct,
                action=action,
                rationale=rationale,
            )
        )

    category_recommendations.sort(key=lambda r: r.recommended_limit, reverse=True)

    # 6. Emergency Fund & 3-Bucket Investment Allocation Blueprint
    monthly_expense_baseline = (
        snapshot.average_monthly_spending
        if snapshot.average_monthly_spending > ZERO
        else (
            needs_recommended
            if needs_recommended > ZERO
            else q2(income_basis * Decimal("0.50"))
        )
    )
    emergency_fund_target = q2(monthly_expense_baseline * Decimal("3"))
    emergency_fund_current = snapshot.total_savings_accumulated
    emergency_coverage_months = (
        q2(emergency_fund_current / monthly_expense_baseline)
        if monthly_expense_baseline > ZERO
        else ZERO
    )

    emergency_ready = (
        emergency_fund_target > ZERO and emergency_fund_current >= emergency_fund_target
    )

    if emergency_ready:
        b1_pct, b2_pct, b3_pct = Decimal("20.00"), Decimal("60.00"), Decimal("20.00")
    else:
        b1_pct, b2_pct, b3_pct = Decimal("50.00"), Decimal("35.00"), Decimal("15.00")

    b1_amt = q2(invest_recommended * (b1_pct / HUNDRED))
    b2_amt = q2(invest_recommended * (b2_pct / HUNDRED))
    b3_amt = max(ZERO, q2(invest_recommended - b1_amt - b2_amt))

    investment_allocations = [
        InvestmentBucketRecommendation(
            bucket_name="1. Emergency Liquid Reserve",
            vehicle_examples="High-Yield Savings / Liquid Mutual Fund / Sweep-in FD",
            allocation_pct=b1_pct,
            monthly_amount=b1_amt,
            purpose=(
                f"Build protected 3-month safety buffer ({sym}{emergency_fund_current:,.2f} / "
                f"{sym}{emergency_fund_target:,.2f} covered — {emergency_coverage_months} mo)."
            ),
        ),
        InvestmentBucketRecommendation(
            bucket_name="2. Long-Term Equity Growth (SIP)",
            vehicle_examples="Broad Index Funds (Nifty 50 / Sensex) & Flexi-Cap SIP",
            allocation_pct=b2_pct,
            monthly_amount=b2_amt,
            purpose="Automate monthly SIP right after payday for 5+ year wealth compounding.",
        ),
        InvestmentBucketRecommendation(
            bucket_name="3. Stability & Short-Term Goals",
            vehicle_examples="Short-Duration Debt Fund / Recurring Deposit (RD) / Gold",
            allocation_pct=b3_pct,
            monthly_amount=b3_amt,
            purpose="Low-volatility cushion for 1–3 year planned purchases and portfolio balance.",
        ),
    ]

    # 7. Coaching headline & actionable notes
    coaching_notes: list[str] = []
    if income_basis <= ZERO:
        headline = (
            "Add your monthly salary or expected income so Balancio can size your exact 60/30/10 spending caps (10% monthly savings) and SIP plan."
        )
        coaching_notes.append(
            "Record a salary credit under Income (or enable Demo INR Data) to unlock rupee-exact category caps and investment buckets."
        )
    else:
        headline = (
            f"On {sym}{income_basis:,.2f}/mo, cap Essentials at {sym}{needs_recommended:,.2f} ({needs_pct}%), "
            f"Wants at {sym}{wants_recommended:,.2f} ({wants_pct}%), and invest {sym}{invest_recommended:,.2f}/mo ({invest_pct}%)."
        )
        if not emergency_ready and emergency_fund_target > ZERO:
            gap = max(ZERO, q2(emergency_fund_target - emergency_fund_current))
            coaching_notes.append(
                f"Priority #1: Your emergency reserve covers {emergency_coverage_months} month(s) ({sym}{gap:,.2f} short of 3-month target {sym}{emergency_fund_target:,.2f}). Route 50% ({sym}{b1_amt:,.2f}/mo) of savings into a Protected Liquid Goal first."
            )
        else:
            coaching_notes.append(
                f"Emergency buffer covers 3+ months! Shift into Wealth Acceleration: route 60% ({sym}{b2_amt:,.2f}/mo) of your investable surplus into broad-market Equity Index SIPs."
            )

        trim_cats = [c for c in category_recommendations if c.action == "trim"]
        if trim_cats:
            top_trim = trim_cats[0]
            coaching_notes.append(
                f"Biggest spending leak: {top_trim.category_name} ({sym}{max(top_trim.current_month_spent, top_trim.historical_monthly_avg):,.2f}). Capping it at {sym}{top_trim.recommended_limit:,.2f}/mo directly protects your investment target."
            )
        coaching_notes.append(
            f"Pay-Yourself-First Rule: Move {sym}{invest_recommended:,.2f} into savings/SIPs on payday, leaving {sym}{snapshot.daily_safe_to_spend:,.2f}/day safe to spend for the next {days_left} day(s)."
        )

    return SmartFinancialPlanResponse(
        period_month=resolved_month,
        currency_code=snapshot.currency_code,
        currency_symbol=sym,
        income_basis=income_basis,
        income_source=income_source,
        fixed_commitments_monthly=fixed_commitments_monthly,
        needs_recommended=needs_recommended,
        needs_pct=needs_pct,
        wants_recommended=wants_recommended,
        wants_pct=wants_pct,
        invest_recommended=invest_recommended,
        invest_pct=invest_pct,
        recommended_daily_discretionary=recommended_daily_discretionary,
        emergency_fund_target=emergency_fund_target,
        emergency_fund_current=emergency_fund_current,
        emergency_coverage_months=emergency_coverage_months,
        headline=headline,
        coaching_notes=coaching_notes,
        category_recommendations=category_recommendations,
        investment_allocations=investment_allocations,
    )


