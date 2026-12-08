from __future__ import annotations

import json
import logging
import re
import time
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Literal, Optional

import httpx
from pydantic import BaseModel, Field, ValidationError

from app.core.config import LLMCandidate, Settings
from app.repositories.base import FinanceRepository
from app.schemas.finance import (
    AIChatResponse,
    AIMessageOut,
    AIStatusResponse,
    BudgetCreate,
    FinancialSnapshot,
    ProfileOut,
    SavingsGoalCreate,
    SmartFinancialPlanResponse,
    TransactionCreate,
)
from app.services.financial_engine import (
    calculate_financial_snapshot,
    evaluate_affordability,
    generate_spending_and_investment_plan,
    q2,
)


# ---------------------------------------------------------------------------
# Pydantic Tool Argument Schemas
# ---------------------------------------------------------------------------


class AffordabilityArgs(BaseModel):
    amount: Decimal = Field(gt=0)


class AnalyzeSpendingArgs(BaseModel):
    period: Literal["this_week", "this_month"] = "this_month"


class AddTransactionToolArgs(BaseModel):
    type: Literal["income", "expense", "deduction"]
    amount: Decimal = Field(gt=0)
    category_name: str = Field(min_length=1, max_length=60)
    occurred_on: date = Field(default_factory=date.today)
    merchant: Optional[str] = Field(default=None, max_length=120)
    notes: Optional[str] = Field(default=None, max_length=500)


class CreateSavingsGoalToolArgs(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    target_amount: Decimal = Field(gt=0)
    target_date: Optional[date] = None
    monthly_contribution_target: Optional[Decimal] = Field(default=None, ge=0)


# ---------------------------------------------------------------------------
# Helpers & Tool Execution
# ---------------------------------------------------------------------------


def _effective_profile(profile: ProfileOut) -> ProfileOut:
    """Apply clean demo defaults when demo_mode_enabled is True without altering stored real profile."""
    if not profile.demo_mode_enabled:
        return profile
    today = date.today()
    ny = today.year + (1 if today.month == 12 else 0)
    nm = 1 if today.month == 12 else today.month + 1
    return profile.model_copy(
        update={
            "full_name": profile.full_name or "Amit",
            "currency_code": "INR",
            "currency_symbol": "₹",
            "starting_balance": Decimal("0.00"),
            "starting_balance_as_of": None,
            "monthly_income_expected": Decimal("52000.00"),
            "salary_day": 1,
            "next_payday": date(ny, nm, 1),
            "monthly_savings_target": Decimal("10000.00"),
        }
    )


def _compute_snapshot(
    repo: FinanceRepository,
    user_id: str,
    active_month: Optional[str] = None,
) -> tuple[ProfileOut, FinancialSnapshot]:
    raw_profile = repo.get_or_create_profile(user_id)
    profile = _effective_profile(raw_profile)
    is_demo = raw_profile.demo_mode_enabled
    snapshot = calculate_financial_snapshot(
        profile=profile,
        transactions=repo.list_transactions(user_id, is_demo=is_demo),
        commitments=repo.list_commitments(user_id, is_demo=is_demo),
        budgets=repo.list_budgets(user_id, is_demo=is_demo),
        savings_goals=repo.list_savings_goals(user_id, is_demo=is_demo),
        savings_contributions=repo.list_savings_contributions(user_id, is_demo=is_demo),
        as_of_date=date.today(),
        period_month_str=active_month,
    )
    return profile, snapshot


logger = logging.getLogger("balancio.ai")

# In-memory health tracking for multi-key / multi-model automatic failover.
# Maps raw api_key -> monotonic timestamp until which a dead/revoked key is skipped.
_DEAD_KEY_UNTIL: dict[str, float] = {}
# Maps (api_key, model) -> monotonic timestamp until which a rate-limited/errored slot cools down.
_SLOT_COOLDOWN_UNTIL: dict[tuple[str, str], float] = {}

_DEAD_KEY_TTL_SECONDS = 3600.0


class LLMFailoverExhaustedError(RuntimeError):
    """Raised when every configured API key and fallback model slot fails."""


def reset_llm_key_health() -> None:
    """Clear in-memory key cooldown and dead-key state (used in tests and config reloads)."""
    _DEAD_KEY_UNTIL.clear()
    _SLOT_COOLDOWN_UNTIL.clear()


def _is_key_dead(api_key: str, now: Optional[float] = None) -> bool:
    ts = now if now is not None else time.monotonic()
    exp = _DEAD_KEY_UNTIL.get(api_key)
    if exp is None:
        return False
    if ts >= exp:
        _DEAD_KEY_UNTIL.pop(api_key, None)
        return False
    return True


def _is_slot_cooling_down(api_key: str, model: str, now: Optional[float] = None) -> bool:
    ts = now if now is not None else time.monotonic()
    exp = _SLOT_COOLDOWN_UNTIL.get((api_key, model))
    if exp is None:
        return False
    if ts >= exp:
        _SLOT_COOLDOWN_UNTIL.pop((api_key, model), None)
        return False
    return True


def _record_candidate_failure(
    candidate: LLMCandidate,
    exc: Exception,
    default_cooldown_seconds: int,
) -> str:
    """
    Classify an HTTP/network failure and mark either the entire API key as dead
    (401/403 or Google AI Studio 400 API_KEY_INVALID) or put `(key, model)` on cooldown (429/404/5xx/timeout).
    Never logs or returns raw API keys.
    """
    now = time.monotonic()
    slot_label = f"{candidate.provider}:{candidate.model}[key#{candidate.key_slot}]"

    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        body_lower = (exc.response.text or "").lower()
        is_invalid_key_400 = code == 400 and any(
            marker in body_lower
            for marker in (
                "api_key_invalid",
                "api key not valid",
                "invalid api key",
                "api key expired",
                "keyInvalid".lower(),
            )
        )
        if code in (401, 403) or is_invalid_key_400:
            _DEAD_KEY_UNTIL[candidate.api_key] = now + _DEAD_KEY_TTL_SECONDS
            reason = f"{slot_label} rejected (HTTP {code} dead/invalid key)"
            logger.warning("LLM failover: %s — rotating to next key", reason)
            return reason

        if code == 429:
            retry_hdr = exc.response.headers.get("Retry-After", "").strip()
            cooldown = float(default_cooldown_seconds)
            if retry_hdr:
                try:
                    cooldown = min(max(float(retry_hdr), 5.0), 3600.0)
                except ValueError:
                    pass
            _SLOT_COOLDOWN_UNTIL[(candidate.api_key, candidate.model)] = now + cooldown
            reason = f"{slot_label} hit rate/quota limit (HTTP 429)"
            logger.warning("LLM failover: %s — rotating to next key/model", reason)
            return reason

        if code == 404:
            _SLOT_COOLDOWN_UNTIL[(candidate.api_key, candidate.model)] = now + 600.0
            reason = f"{slot_label} model unavailable (HTTP 404)"
            logger.warning("LLM failover: %s — trying next model/key", reason)
            return reason

        _SLOT_COOLDOWN_UNTIL[(candidate.api_key, candidate.model)] = now + min(
            float(default_cooldown_seconds), 30.0
        )
        reason = f"{slot_label} returned HTTP {code}"
        logger.warning("LLM failover: %s — trying next candidate", reason)
        return reason

    _SLOT_COOLDOWN_UNTIL[(candidate.api_key, candidate.model)] = now + min(
        float(default_cooldown_seconds), 20.0
    )
    reason = f"{slot_label} network error ({type(exc).__name__})"
    logger.warning("LLM failover: %s — trying next candidate", reason)
    return reason


def get_ai_status(settings: Settings) -> AIStatusResponse:
    candidates = settings.llm_candidates
    if candidates:
        primary = candidates[0]
        unique_keys = list(dict.fromkeys(c.api_key for c in candidates))
        total_keys = len(unique_keys)
        active_keys = sum(1 for k in unique_keys if not _is_key_dead(k))
        fallback_models = [
            m for m in dict.fromkeys(c.model for c in candidates) if m != primary.model
        ]
        fb_note = (
            f" + model failover ({', '.join(fallback_models)})"
            if fallback_models
            else ""
        )
        if total_keys > 1:
            msg = (
                f"Connected to {primary.provider} ({primary.model}) with {total_keys} API keys armed "
                f"({active_keys} healthy) for automatic key rotation{fb_note}."
            )
        else:
            msg = (
                f"Connected to {primary.provider} ({primary.model}) with 1 API key"
                f"{fb_note}. Add comma-separated keys in GEMINI_API_KEYS for multi-key failover."
            )
        return AIStatusResponse(
            llm_configured=True,
            provider=primary.provider,
            model=primary.model,
            mode="llm_tool_calling",
            total_keys=total_keys,
            active_keys=active_keys,
            fallback_models=fallback_models,
            message=msg,
        )
    return AIStatusResponse(
        llm_configured=False,
        provider=settings.llm_provider,
        model=settings.llm_model,
        mode="deterministic_fallback",
        total_keys=0,
        active_keys=0,
        fallback_models=[],
        message=(
            "No LLM API keys configured. Running in Deterministic Tool Mode—"
            "core financial questions and transaction entry work via the Financial Engine. "
            "Add comma-separated free Google AI Studio keys to GEMINI_API_KEYS in .env for automatic failover."
        ),
    )


def _execute_read_tool(
    tool_name: str,
    args: dict[str, Any],
    repo: FinanceRepository,
    user_id: str,
    active_month: Optional[str],
) -> dict[str, Any]:
    profile, snap = _compute_snapshot(repo, user_id, active_month)
    is_demo = profile.demo_mode_enabled
    sym = snap.currency_symbol

    if tool_name == "get_financial_summary":
        return {
            "currency": snap.currency_code,
            "symbol": sym,
            "available_balance": str(snap.available_balance),
            "monthly_income": str(snap.monthly_income),
            "total_expenses": str(snap.total_expenses),
            "monthly_deductions": str(snap.monthly_deductions),
            "today_spending": str(snap.today_spending),
            "average_monthly_spending": str(snap.average_monthly_spending),
            "active_spending_months": snap.active_spending_months,
            "monthly_net_savings": str(snap.monthly_net_savings),
            "reserved_commitments": str(snap.reserved_commitments),
            "protected_savings_reserved": str(snap.protected_savings_reserved),
            "discretionary_remaining": str(snap.discretionary_remaining),
            "daily_safe_to_spend": str(snap.daily_safe_to_spend),
            "days_until_payday": snap.days_until_payday,
            "effective_payday": snap.effective_payday.isoformat(),
            "is_deficit": snap.is_deficit,
            "will_last_until_payday": snap.will_last_until_payday,
        }

    if tool_name == "calculate_safe_spending":
        return {
            "symbol": sym,
            "recorded_balance": str(snap.recorded_balance),
            "reserved_commitments": str(snap.reserved_commitments),
            "protected_savings_reserved": str(snap.protected_savings_reserved),
            "discretionary_remaining": str(snap.discretionary_remaining),
            "days_until_payday": snap.days_until_payday,
            "effective_payday": snap.effective_payday.isoformat(),
            "daily_safe_to_spend": str(snap.daily_safe_to_spend),
            "will_last_until_payday": snap.will_last_until_payday,
            "is_deficit": snap.is_deficit,
        }

    if tool_name == "check_affordability":
        parsed = AffordabilityArgs(**args)
        return evaluate_affordability(snap, parsed.amount)

    if tool_name == "get_budget_status":
        return {
            "period_month": snap.period_month,
            "symbol": sym,
            "total_budget_limit": str(snap.monthly_budget_limit_total),
            "total_budget_spent": str(snap.monthly_budget_spent_total),
            "budgets": [
                {
                    "category": b.category_name,
                    "limit": str(b.limit_amount),
                    "spent": str(b.spent_amount),
                    "remaining": str(b.remaining_amount),
                    "utilization_pct": str(b.utilization_pct),
                    "status": b.status,
                }
                for b in snap.budget_statuses
            ],
        }

    if tool_name == "analyze_spending":
        parsed = AnalyzeSpendingArgs(**args)
        txs = repo.list_transactions(user_id, is_demo=is_demo)
        today = date.today()
        if parsed.period == "this_week":
            week_start = today - timedelta(days=6)
            filtered = [
                t
                for t in txs
                if t.type in ("expense", "deduction") and week_start <= t.occurred_on <= today
            ]
            cats: dict[str, Decimal] = {}
            for t in filtered:
                cats[t.category_name] = q2(cats.get(t.category_name, Decimal("0.00")) + t.amount)
            return {
                "period": "this_week",
                "symbol": sym,
                "total_spent": str(snap.weekly_expenses),
                "transaction_count": len(filtered),
                "top_categories": [
                    {"category": k, "amount": str(v)}
                    for k, v in sorted(cats.items(), key=lambda x: x[1], reverse=True)
                ],
            }
        return {
            "period": snap.period_month,
            "symbol": sym,
            "total_spent": str(snap.total_expenses),
            "category_breakdown": [
                {
                    "category": c.category_name,
                    "amount": str(c.amount),
                    "share_pct": str(c.share_pct),
                }
                for c in snap.category_breakdown
            ],
        }

    if tool_name == "list_upcoming_commitments":
        commitments = [c for c in repo.list_commitments(user_id, is_demo=is_demo) if c.status == "upcoming"]
        return {
            "symbol": sym,
            "total_reserved": str(snap.reserved_commitments),
            "commitments": [
                {
                    "title": c.title,
                    "amount": str(c.amount),
                    "due_date": c.next_due_date.isoformat(),
                    "reserve_in_safe_spend": c.reserve_in_safe_spend,
                }
                for c in commitments
            ],
        }

    if tool_name == "plan_salary_allocation":
        salary_base = snap.monthly_income if snap.monthly_income > 0 else q2(profile.monthly_income_expected)
        savings_target = q2(profile.monthly_savings_target) or q2(salary_base * Decimal("0.10"))
        commitments_total = snap.reserved_commitments
        remaining_for_living = q2(salary_base - commitments_total - savings_target)
        daily_target = (
            q2(remaining_for_living / Decimal(snap.days_until_payday))
            if remaining_for_living > 0
            else Decimal("0.00")
        )
        return {
            "symbol": sym,
            "salary_basis": str(salary_base),
            "upcoming_commitments": str(commitments_total),
            "recommended_savings": str(savings_target),
            "discretionary_budget": str(remaining_for_living),
            "suggested_daily_limit": str(daily_target),
            "days_until_payday": snap.days_until_payday,
        }

    if tool_name == "recommend_spending_limits_and_investments":
        plan = generate_spending_and_investment_plan(
            profile=profile,
            snapshot=snap,
            transactions=repo.list_transactions(user_id, is_demo=is_demo),
            commitments=repo.list_commitments(user_id, is_demo=is_demo),
            budgets=repo.list_budgets(user_id, is_demo=is_demo),
        )
        return json.loads(plan.model_dump_json())

    raise ValueError(f"Unknown read tool: {tool_name}")


# ---------------------------------------------------------------------------
# Deterministic Fallback Interpreter (when LLM_API_KEY is not set)
# ---------------------------------------------------------------------------


def _infer_category_from_text(text: str) -> str:
    lower = text.lower()
    mapping = [
        (("food", "lunch", "dinner", "breakfast", "zomato", "swiggy", "restaurant", "coffee", "snack", "groceries"), "Food"),
        (("travel", "uber", "ola", "metro", "cab", "auto", "fuel", "petrol", "bus", "train", "flight"), "Travel"),
        (("shopping", "amazon", "flipkart", "clothes", "shoes"), "Shopping"),
        (("rent", "house rent", "lease"), "Rent"),
        (("bill", "electricity", "water", "gas", "wifi", "internet", "recharge", "utility"), "Bills"),
        (("doctor", "medicine", "pharmacy", "hospital", "health", "healthcare", "clinic"), "Healthcare"),
        (("subscription", "netflix", "spotify", "prime", "youtube", "icloud"), "Subscriptions"),
        (("loan", "emi", "repayment", "installment"), "Loan Repayment"),
        (("bank", "charge", "fee", "deduction", "tax", "tds", "gst"), "Bank Charges"),
        (("salary", "payroll", "stipend", "bonus"), "Salary"),
    ]
    for keywords, category in mapping:
        if any(k in lower for k in keywords):
            return category
    return "Other"


def _extract_amount(text: str) -> Optional[Decimal]:
    match = re.search(r"(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)", text, flags=re.IGNORECASE)
    if not match:
        return None
    raw = match.group(1).replace(",", "")
    try:
        val = q2(raw)
        return val if val > Decimal("0.00") else None
    except Exception:
        return None


def _run_deterministic_fallback(
    message: str,
    repo: FinanceRepository,
    user_id: str,
    active_month: Optional[str],
    settings: Settings,
) -> tuple[str, Optional[str], Optional[dict], bool, Optional[dict]]:
    """
    Route core user queries strictly through Pydantic-validated backend tools
    when no LLM API key is configured. Never fabricates balances.
    """
    text = message.strip()
    lower = text.lower()
    profile, snap = _compute_snapshot(repo, user_id, active_month)
    sym = snap.currency_symbol

    # 0. Create savings goal intent ("Create a savings goal for Emergency Fund of ₹50,000")
    if any(
        k in lower
        for k in (
            "create savings goal",
            "create a savings goal",
            "new savings goal",
            "add savings goal",
            "set savings goal",
        )
    ):
        amount = _extract_amount(text)
        if amount is None:
            return (
                "Tell me the goal name and target amount (e.g., 'Create a savings goal for Emergency Fund of ₹50,000') and I will prepare it for confirmation.",
                None,
                None,
                False,
                None,
            )
        name_match = re.search(r"for\s+([A-Za-z0-9 &_-]{2,60}?)(?:\s+of|\s+target|\s+₹|\s+\d|$)", text, flags=re.IGNORECASE)
        goal_name = name_match.group(1).strip().title() if name_match else "Emergency Fund"
        validated_goal = CreateSavingsGoalToolArgs(name=goal_name, target_amount=amount)
        pending_goal = {
            "action_type": "create_savings_goal",
            "summary": f"Create protected savings goal '{validated_goal.name}' with target {sym}{validated_goal.target_amount:,.2f}",
            "data": {
                "name": validated_goal.name,
                "target_amount": str(validated_goal.target_amount),
                "target_date": None,
            },
        }
        reply = (
            f"Please confirm creating this savings goal:\n"
            f"- **Goal**: {validated_goal.name}\n"
            f"- **Target**: {sym}{validated_goal.target_amount:,.2f}\n\n"
            f"Click **Confirm & Record** below to save it to your Savings Planner."
        )
        return reply, "create_savings_goal", {"pending": True}, True, pending_goal

    # 1. Record / add transaction intent
    if any(k in lower for k in ("record", "add expense", "spent", "log expense", "add income", "received")):
        if "salary" in lower and ("allocate" in lower or "help me" in lower or "plan" in lower):
            res = _execute_read_tool("plan_salary_allocation", {}, repo, user_id, active_month)
            reply = (
                f"Here is a grounded salary allocation plan based on your ledger (basis {sym}{Decimal(res['salary_basis']):,.2f}):\n"
                f"1. **Upcoming Commitments**: Reserve {sym}{Decimal(res['upcoming_commitments']):,.2f}\n"
                f"2. **Protected Savings**: Allocate {sym}{Decimal(res['recommended_savings']):,.2f}\n"
                f"3. **Living & Discretionary Pool**: {sym}{Decimal(res['discretionary_budget']):,.2f} "
                f"(~{sym}{Decimal(res['suggested_daily_limit']):,.2f}/day across {res['days_until_payday']} day(s) until payday)."
            )
            return reply, "plan_salary_allocation", res, False, None

        amount = _extract_amount(text)
        tx_type: Literal["income", "expense", "deduction"] = (
            "income"
            if any(w in lower for w in ("income", "salary", "received", "earned", "credited"))
            else "deduction"
            if any(w in lower for w in ("deduction", "deducted", "bank charge", "emi", "tax", "tds"))
            else "expense"
        )
        if amount is None:
            return (
                "I can prepare that transaction for you, but I need an exact positive amount (for example: 'Record an expense of ₹250 for food').",
                None,
                None,
                False,
                None,
            )

        category = _infer_category_from_text(text)
        if tx_type == "income" and category == "Other":
            category = "Other Income"

        validated = AddTransactionToolArgs(
            type=tx_type,
            amount=amount,
            category_name=category,
            occurred_on=date.today(),
            notes=text[:200],
        )
        pending = {
            "action_type": "add_transaction",
            "summary": f"Record {validated.type} of {sym}{validated.amount:,.2f} under {validated.category_name} on {validated.occurred_on.isoformat()}",
            "data": {
                "type": validated.type,
                "amount": str(validated.amount),
                "category_name": validated.category_name,
                "occurred_on": validated.occurred_on.isoformat(),
                "merchant": validated.merchant,
                "notes": validated.notes,
            },
        }
        reply = (
            f"Please confirm before I write to your ledger:\n"
            f"- **Type**: {validated.type.title()}\n"
            f"- **Amount**: {sym}{validated.amount:,.2f}\n"
            f"- **Category**: {validated.category_name}\n"
            f"- **Date**: {validated.occurred_on.isoformat()}\n\n"
            f"Click **Confirm & Record** below to save it and recalculate your daily safe spend."
        )
        return reply, "add_transaction", {"pending": True}, True, pending

    # 2. Affordability check ("Can I afford ₹2,000?")
    if "afford" in lower or ("buy" in lower and _extract_amount(text) is not None):
        amt = _extract_amount(text)
        if amt is None:
            return (
                "Tell me the purchase amount (e.g., 'Can I afford ₹2,000?') and I will test it against your discretionary funds.",
                None,
                None,
                False,
                None,
            )
        res = _execute_read_tool("check_affordability", {"amount": str(amt)}, repo, user_id, active_month)
        return res["verdict"], "check_affordability", res, False, None

    # 2b. Smart Spending Limits & Investment Blueprint ("Recommend spending limits & how to spend and invest")
    if any(
        kw in lower
        for kw in (
            "invest",
            "sip",
            "mutual fund",
            "index fund",
            "recommend",
            "spending limit",
            "category limit",
            "60/30/10",
            "50/30/20",
            "how should i spend",
            "how to spend",
            "wealth",
            "portfolio",
        )
    ):
        is_demo = profile.demo_mode_enabled
        plan = generate_spending_and_investment_plan(
            profile=profile,
            snapshot=snap,
            transactions=repo.list_transactions(user_id, is_demo=is_demo),
            commitments=repo.list_commitments(user_id, is_demo=is_demo),
            budgets=repo.list_budgets(user_id, is_demo=is_demo),
        )
        res = json.loads(plan.model_dump_json())

        if plan.income_basis <= Decimal("0.00") and not plan.category_recommendations:
            reply = (
                f"**{plan.headline}**\n\n"
                f"Once you record your monthly salary (or click **Try Demo INR Data**), I will automatically:\n"
                f"1. Size your **Essentials / Wants / Investment** split\n"
                f"2. Recommend exact **monthly category spending limits**\n"
                f"3. Build your **3-bucket monthly investment plan** (Emergency Liquid Reserve, Index Equity SIP, and Debt/Short-Term Stability)."
            )
            return reply, "recommend_spending_limits_and_investments", res, False, None

        cat_lines = [
            f"- **{c.category_name}** ({c.tier}): Cap at **{sym}{c.recommended_limit:,.2f}/mo** "
            f"(spent {sym}{c.current_month_spent:,.2f})"
            + (" — *Trim*" if c.action == "trim" else "")
            for c in plan.category_recommendations[:6]
        ]
        inv_lines = [
            f"- **{b.bucket_name}** ({b.allocation_pct}%): **{sym}{b.monthly_amount:,.2f}/mo** via *{b.vehicle_examples}*"
            for b in plan.investment_allocations
        ]
        note_lines = [f"- {n}" for n in plan.coaching_notes]

        sections = [
            f"### Spend & Invest Blueprint ({plan.period_month})",
            plan.headline,
        ]
        if cat_lines:
            sections.append("**Recommended Category Spending Limits:**\n" + "\n".join(cat_lines))
        if plan.invest_recommended > Decimal("0.00"):
            sections.append("**How to Invest Your Surplus:**\n" + "\n".join(inv_lines))
        if note_lines:
            sections.append("**Key Takeaways:**\n" + "\n".join(note_lines))

        wants_apply = any(w in lower for w in ("apply", "set limit", "set budget", "save limit"))
        should_offer_apply = bool(plan.category_recommendations) and (
            wants_apply or len(snap.budget_statuses) == 0
        )

        if should_offer_apply:
            budgets_payload = [
                {
                    "category_name": c.category_name,
                    "recommended_limit": str(c.recommended_limit),
                    "tier": c.tier,
                    "rationale": c.rationale,
                }
                for c in plan.category_recommendations
            ]
            pending = {
                "action_type": "apply_recommended_budgets",
                "summary": f"Apply {len(budgets_payload)} recommended monthly spending limits for {plan.period_month}",
                "data": {
                    "period_month": plan.period_month,
                    "budgets": budgets_payload,
                },
            }
            sections.append(
                "Click **Confirm & Record** below to apply all recommended monthly spending limits to your Budget Manager."
            )
            return (
                "\n\n".join(sections),
                "apply_recommended_budgets",
                {"pending": True, "count": len(budgets_payload)},
                True,
                pending,
            )

        return (
            "\n\n".join(sections),
            "recommend_spending_limits_and_investments",
            res,
            False,
            None,
        )

    # 3. Today's spending ("How much did I spend today?")
    if ("spend today" in lower or "spent today" in lower or "today's spending" in lower) and "can i spend today" not in lower:
        res = _execute_read_tool("get_financial_summary", {}, repo, user_id, active_month)
        reply = (
            f"Today's total recorded spending (expenses & deductions) is **{sym}{snap.today_spending:,.2f}**. "
            f"Your remaining daily safe-spending allowance is **{sym}{snap.daily_safe_to_spend:,.2f}/day**."
        )
        return reply, "get_financial_summary", res, False, None

    # 3b. Average monthly spending ("What is my average monthly spending?")
    if "average" in lower and ("monthly" in lower or "spend" in lower or "spending" in lower):
        res = _execute_read_tool("get_financial_summary", {}, repo, user_id, active_month)
        if snap.active_spending_months == 0:
            reply = "You don't have any recorded expenses yet, so your average monthly spending is **₹0.00**."
        else:
            reply = (
                f"Your average monthly spending is **{sym}{snap.average_monthly_spending:,.2f}** "
                f"across **{snap.active_spending_months}** active month(s) of recorded expenses. "
                f"This month ({snap.period_month}), you have spent **{sym}{snap.total_expenses:,.2f}**."
            )
        return reply, "get_financial_summary", res, False, None

    # 3c. Daily safe spend ("How much can I spend today?")
    if "spend today" in lower or "safe spend" in lower or "daily" in lower or "allowance" in lower:
        res = _execute_read_tool("calculate_safe_spending", {}, repo, user_id, active_month)
        if snap.is_deficit:
            reply = (
                f"Your daily safe-spending allowance is **{sym}0.00/day** right now because reserved commitments "
                f"({sym}{snap.reserved_commitments:,.2f}) and protected savings ({sym}{snap.protected_savings_reserved:,.2f}) "
                f"exceed your recorded balance ({sym}{snap.recorded_balance:,.2f}) by {sym}{abs(snap.discretionary_remaining):,.2f}."
            )
        else:
            reply = (
                f"You can safely spend up to **{sym}{snap.daily_safe_to_spend:,.2f} today** without touching your upcoming "
                f"commitments ({sym}{snap.reserved_commitments:,.2f}) or protected savings ({sym}{snap.protected_savings_reserved:,.2f}). "
                f"You have **{sym}{snap.discretionary_remaining:,.2f}** in discretionary funds across **{snap.days_until_payday} day(s)** "
                f"until payday ({snap.effective_payday.strftime('%d %b %Y')})."
            )
        return reply, "calculate_safe_spending", res, False, None

    # 4. Will money last until payday?
    if "last" in lower or "payday" in lower or "run out" in lower:
        res = _execute_read_tool("calculate_safe_spending", {}, repo, user_id, active_month)
        if snap.is_deficit:
            reply = (
                f"Warning: At your current balance of {sym}{snap.recorded_balance:,.2f}, your upcoming commitments "
                f"({sym}{snap.reserved_commitments:,.2f}) and protected savings ({sym}{snap.protected_savings_reserved:,.2f}) "
                f"leave a shortfall of {sym}{abs(snap.discretionary_remaining):,.2f} before {snap.effective_payday.strftime('%d %b %Y')}."
            )
        else:
            status_txt = "on track to last until payday" if snap.will_last_until_payday else "tight relative to your recent spending pace"
            reply = (
                f"Your discretionary buffer is **{status_txt}**. After reserving {sym}{snap.reserved_commitments:,.2f} "
                f"for commitments and {sym}{snap.protected_savings_reserved:,.2f} for protected savings, you have "
                f"**{sym}{snap.discretionary_remaining:,.2f}** left ({sym}{snap.daily_safe_to_spend:,.2f}/day for {snap.days_until_payday} day(s))."
            )
        return reply, "calculate_safe_spending", res, False, None

    # 5. Weekly spending
    if "this week" in lower or "weekly" in lower:
        res = _execute_read_tool("analyze_spending", {"period": "this_week"}, repo, user_id, active_month)
        top = res["top_categories"][:3]
        breakdown = ", ".join(f"{c['category']}: {sym}{Decimal(c['amount']):,.2f}" for c in top) if top else "no recorded expenses"
        reply = (
            f"Over the last 7 days, you spent **{sym}{snap.weekly_expenses:,.2f}** across "
            f"{res['transaction_count']} transaction(s) ({breakdown})."
        )
        return reply, "analyze_spending", res, False, None

    # 6. Where am I spending most / spending breakdown
    if "where" in lower or "most" in lower or "spending" in lower or "category" in lower or "insights" in lower:
        res = _execute_read_tool("analyze_spending", {"period": "this_month"}, repo, user_id, active_month)
        if not snap.category_breakdown:
            reply = f"No expenses are recorded yet for {snap.period_month}."
        else:
            top = snap.category_breakdown[0]
            lines = [
                f"- **{c.category_name}**: {sym}{c.amount:,.2f} ({c.share_pct}%)"
                for c in snap.category_breakdown[:5]
            ]
            reply = (
                f"Your highest spending category in **{snap.period_month}** is **{top.category_name}** "
                f"at **{sym}{top.amount:,.2f}** ({top.share_pct}% of your {sym}{snap.total_expenses:,.2f} total):\n"
                + "\n".join(lines)
            )
        return reply, "analyze_spending", res, False, None

    # 7. Budgets
    if "budget" in lower:
        res = _execute_read_tool("get_budget_status", {}, repo, user_id, active_month)
        if not snap.budget_statuses:
            reply = f"No category budgets are set for {snap.period_month}. Visit **Budget Manager** to set monthly limits."
        else:
            lines = [
                f"- **{b.category_name}**: {sym}{b.spent_amount:,.2f} / {sym}{b.limit_amount:,.2f} ({b.utilization_pct}% — {b.status.upper()})"
                for b in snap.budget_statuses
            ]
            reply = f"Budget status for **{snap.period_month}**:\n" + "\n".join(lines)
        return reply, "get_budget_status", res, False, None

    # 8. Commitments / upcoming bills
    if "commitment" in lower or "bill" in lower or "upcoming" in lower or "due" in lower:
        res = _execute_read_tool("list_upcoming_commitments", {}, repo, user_id, active_month)
        items = res["commitments"]
        if not items:
            reply = "You have no upcoming unpaid commitments recorded."
        else:
            lines = [f"- **{c['title']}**: {sym}{Decimal(c['amount']):,.2f} due {c['due_date']}" for c in items]
            reply = f"Upcoming commitments totaling **{sym}{snap.reserved_commitments:,.2f}**:\n" + "\n".join(lines)
        return reply, "list_upcoming_commitments", res, False, None

    # 9. Savings recommendation ("How much can I save this month?")
    if "save" in lower or "saving" in lower:
        res = _execute_read_tool("get_financial_summary", {}, repo, user_id, active_month)
        net = snap.monthly_net_savings
        if net > Decimal("0.00"):
            reply = (
                f"In **{snap.period_month}**, your net monthly savings capacity (Income {sym}{snap.monthly_income:,.2f} "
                f"- Expenses {sym}{snap.total_expenses:,.2f}) is **{sym}{net:,.2f}**. "
                f"After reserving upcoming commitments ({sym}{snap.reserved_commitments:,.2f}), your remaining "
                f"discretionary balance is **{sym}{snap.discretionary_remaining:,.2f}**."
            )
        else:
            reply = (
                f"In **{snap.period_month}**, expenses ({sym}{snap.total_expenses:,.2f}) currently exceed or match "
                f"monthly income ({sym}{snap.monthly_income:,.2f}), so net monthly savings is **{sym}{net:,.2f}**. "
                f"Your recorded available balance is **{sym}{snap.available_balance:,.2f}**."
            )
        return reply, "get_financial_summary", res, False, None

    # 10. Balance / "How much money is left?" / general summary
    if any(k in lower for k in ("how much", "left", "balance", "money do i have", "summary", "snapshot", "status")):
        res = _execute_read_tool("get_financial_summary", {}, repo, user_id, active_month)
        reply = (
            f"Here is your live ledger summary for **{snap.period_month}**:\n"
            f"- **Total Available Balance**: {sym}{snap.recorded_balance:,.2f}\n"
            f"- **Today's Spending**: {sym}{snap.today_spending:,.2f}\n"
            f"- **Monthly Spending**: {sym}{snap.total_expenses:,.2f}\n"
            f"- **Reserved Commitments & Protected Savings**: {sym}{(snap.reserved_commitments + snap.protected_savings_reserved):,.2f}\n"
            f"- **Discretionary Left**: {sym}{snap.discretionary_remaining:,.2f}\n"
            f"- **Daily Safe-to-Spend**: {sym}{snap.daily_safe_to_spend:,.2f}/day ({snap.days_until_payday} day(s) to payday)"
        )
        return reply, "get_financial_summary", res, False, None

    # Graceful setup guidance for open-ended queries when LLM_API_KEY is unset
    res = _execute_read_tool("get_financial_summary", {}, repo, user_id, active_month)
    reply = (
        f"I am running in **Deterministic Tool Mode** because `LLM_API_KEY` is not configured in `.env`. "
        f"Your current recorded balance is **{sym}{snap.recorded_balance:,.2f}** and daily safe spend is **{sym}{snap.daily_safe_to_spend:,.2f}/day**.\n\n"
        f"You can ask me specific questions like:\n"
        f"- *How much can I spend today?*\n"
        f"- *Can I afford ₹2,000?*\n"
        f"- *Where is my money going?*\n"
        f"- *Will my money last until payday?*\n"
        f"- *Record an expense of ₹250 for food*\n\n"
        f"To enable open-ended conversational reasoning, add `LLM_API_KEY` (and `LLM_PROVIDER` / `LLM_MODEL`) to `.env`."
    )
    return reply, "get_financial_summary", res, False, None


# ---------------------------------------------------------------------------
# OpenAI / Compatible LLM Tool-Calling Loop (when LLM_API_KEY is configured)
# ---------------------------------------------------------------------------


OPENAI_TOOL_DEFINITIONS = [
    {
        "type": "function",
        "function": {
            "name": "get_financial_summary",
            "description": "Get exact recorded balance, income, expenses, reserved commitments, protected savings, discretionary funds, and daily safe spend.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "calculate_safe_spending",
            "description": "Calculate discretionary remaining money, payday countdown, and daily safe-spending allowance.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "check_affordability",
            "description": "Evaluate whether the user can afford a purchase amount before payday.",
            "parameters": {
                "type": "object",
                "properties": {"amount": {"type": "number", "description": "Purchase amount > 0"}},
                "required": ["amount"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_budget_status",
            "description": "Get monthly category budget limits, spent amounts, remaining amounts, and overspending warnings.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "analyze_spending",
            "description": "Analyze expenses by category for this_week or this_month.",
            "parameters": {
                "type": "object",
                "properties": {"period": {"type": "string", "enum": ["this_week", "this_month"]}},
                "required": ["period"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_upcoming_commitments",
            "description": "List upcoming unpaid bills/commitments and due dates.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "plan_salary_allocation",
            "description": "Recommend how to allocate monthly salary across commitments, savings, and daily spending.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "recommend_spending_limits_and_investments",
            "description": "Analyze historical category spending, income, fixed bills, and emergency buffer to recommend exact monthly category spending limits and a 3-bucket investment plan (Emergency Liquid Reserve, Equity Index SIP, and Debt/Stability).",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "apply_recommended_budgets",
            "description": "Queue the recommended monthly category spending limits for user confirmation so they are saved into Budget Manager.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_transaction",
            "description": "Prepare a validated income or expense transaction for user confirmation.",
            "parameters": {
                "type": "object",
                "properties": {
                    "type": {"type": "string", "enum": ["income", "expense", "deduction"]},
                    "amount": {"type": "number"},
                    "category_name": {"type": "string"},
                    "occurred_on": {"type": "string", "description": "YYYY-MM-DD"},
                    "merchant": {"type": "string"},
                    "notes": {"type": "string"},
                },
                "required": ["type", "amount", "category_name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "create_savings_goal",
            "description": "Prepare a protected savings goal for user confirmation.",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "target_amount": {"type": "number", "description": "Target savings amount > 0"},
                    "target_date": {"type": "string", "description": "Optional YYYY-MM-DD target date"},
                },
                "required": ["name", "target_amount"],
            },
        },
    },
]


def _order_candidates_for_attempt(
    candidates: list[LLMCandidate],
    preferred: Optional[LLMCandidate],
) -> list[LLMCandidate]:
    """
    Order healthy (non-dead, non-cooling-down) candidates first, keeping `preferred`
    sticky across multi-turn tool calls when healthy. If all non-dead keys are in
    rate-limit cooldown, append earliest-expiring non-dead slots as a last resort.
    """
    now = time.monotonic()
    ordered_base = list(candidates)
    if preferred is not None and preferred in ordered_base:
        ordered_base.remove(preferred)
        ordered_base.insert(0, preferred)

    ready: list[LLMCandidate] = []
    cooling: list[LLMCandidate] = []
    for c in ordered_base:
        if _is_key_dead(c.api_key, now):
            continue
        if _is_slot_cooling_down(c.api_key, c.model, now):
            cooling.append(c)
        else:
            ready.append(c)

    if ready:
        return ready

    cooling.sort(key=lambda c: _SLOT_COOLDOWN_UNTIL.get((c.api_key, c.model), 0.0))
    return cooling


def _sanitize_messages_for_provider(
    messages: list[dict[str, Any]],
    provider: str,
) -> list[dict[str, Any]]:
    """Strip Gemini-specific `extra_content` on tool_calls only if failing over to a non-Gemini provider."""
    if provider == "gemini":
        return messages
    cleaned: list[dict[str, Any]] = []
    for m in messages:
        if m.get("role") == "assistant" and m.get("tool_calls"):
            sanitized_tcs = [
                {k: v for k, v in tc.items() if k != "extra_content"}
                for tc in m["tool_calls"]
            ]
            cleaned.append({**m, "tool_calls": sanitized_tcs})
        else:
            cleaned.append(m)
    return cleaned


async def _post_chat_completion_with_failover(
    *,
    client: httpx.AsyncClient,
    messages: list[dict[str, Any]],
    candidates: list[LLMCandidate],
    preferred: Optional[LLMCandidate],
    settings: Settings,
) -> tuple[dict[str, Any], LLMCandidate]:
    """
    Execute a chat completion request across the candidate key/model pool.
    Automatically rotates on dead keys (400 invalid key / 401 / 403), quota/rate limits (429),
    unavailable models (404), server errors (5xx), or timeouts.
    """
    attempt_order = _order_candidates_for_attempt(candidates, preferred)
    if not attempt_order:
        raise LLMFailoverExhaustedError("All configured API keys are currently marked dead/invalid.")

    failures: list[str] = []
    for candidate in attempt_order:
        url = f"{candidate.base_url.rstrip('/')}/chat/completions"
        payload_messages = _sanitize_messages_for_provider(messages, candidate.provider)
        try:
            resp = await client.post(
                url,
                headers={"Authorization": f"Bearer {candidate.api_key}"},
                json={
                    "model": candidate.model,
                    "messages": payload_messages,
                    "tools": OPENAI_TOOL_DEFINITIONS,
                    "tool_choice": "auto",
                    "temperature": 0.2,
                },
            )
            resp.raise_for_status()
            data = resp.json()
            choice = data["choices"][0]["message"]
            _SLOT_COOLDOWN_UNTIL.pop((candidate.api_key, candidate.model), None)
            return choice, candidate
        except Exception as exc:
            reason = _record_candidate_failure(
                candidate, exc, settings.llm_key_cooldown_seconds
            )
            failures.append(reason)
            continue

    raise LLMFailoverExhaustedError(
        f"Exhausted {len(failures)} LLM key/model slot(s): {'; '.join(failures)}"
    )


async def _run_openai_compatible_chat(
    message: str,
    history: list[AIMessageOut],
    repo: FinanceRepository,
    user_id: str,
    active_month: Optional[str],
    settings: Settings,
) -> tuple[str, Optional[str], Optional[dict], bool, Optional[dict]]:
    candidates = settings.llm_candidates
    if not candidates:
        raise LLMFailoverExhaustedError("No LLM candidates configured.")

    system_prompt = (
        "You are Personal AI Accountant, a disciplined, clear, non-judgmental personal financial advisor. "
        "NEVER calculate or invent balances, totals, limits, or investment figures yourself—always invoke the provided backend tools "
        "and cite only exact values returned by tools. When asked how to spend, budget, or invest, invoke "
        "recommend_spending_limits_and_investments (and apply_recommended_budgets if the user wants to set/apply those limits). "
        "You recommend and explain; you never transfer money or execute banking actions. "
        "If the user wants to record a transaction and details are clear, call add_transaction (which queues it for user confirmation); "
        "if amount, type, or category is missing, ask a brief clarifying question."
    )

    messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    for h in history[-8:]:
        if h.role in ("user", "assistant"):
            messages.append({"role": h.role, "content": h.content})
    messages.append({"role": "user", "content": message})

    last_tool_name: Optional[str] = None
    last_tool_result: Optional[dict] = None
    pending_action: Optional[dict] = None
    requires_confirmation = False
    sticky_candidate: Optional[LLMCandidate] = None

    async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds) as client:
        for _ in range(4):
            choice, sticky_candidate = await _post_chat_completion_with_failover(
                client=client,
                messages=messages,
                candidates=candidates,
                preferred=sticky_candidate,
                settings=settings,
            )
            tool_calls = choice.get("tool_calls") or []
            if not tool_calls:
                return (
                    choice.get("content") or "Here is your financial update.",
                    last_tool_name,
                    last_tool_result,
                    requires_confirmation,
                    pending_action,
                )

            messages.append(choice)
            for tc in tool_calls:
                fn_name = tc["function"]["name"]
                raw_args = json.loads(tc["function"].get("arguments") or "{}")
                last_tool_name = fn_name

                if fn_name == "add_transaction":
                    try:
                        parsed = AddTransactionToolArgs(**raw_args)
                        profile = _effective_profile(repo.get_or_create_profile(user_id))
                        sym = profile.currency_symbol
                        requires_confirmation = True
                        pending_action = {
                            "action_type": "add_transaction",
                            "summary": f"Record {parsed.type} of {sym}{parsed.amount:,.2f} under {parsed.category_name} on {parsed.occurred_on.isoformat()}",
                            "data": {
                                "type": parsed.type,
                                "amount": str(parsed.amount),
                                "category_name": parsed.category_name,
                                "occurred_on": parsed.occurred_on.isoformat(),
                                "merchant": parsed.merchant,
                                "notes": parsed.notes,
                            },
                        }
                        tool_out = {"status": "awaiting_user_confirmation", **pending_action}
                    except ValidationError as exc:
                        tool_out = {"error": f"Invalid transaction arguments: {exc}"}
                elif fn_name == "apply_recommended_budgets":
                    plan_dict = _execute_read_tool(
                        "recommend_spending_limits_and_investments",
                        {},
                        repo,
                        user_id,
                        active_month,
                    )
                    recs = plan_dict.get("category_recommendations") or []
                    if not recs:
                        tool_out = {"error": "No category spending limits available yet—record income or expenses first."}
                    else:
                        requires_confirmation = True
                        budgets_payload = [
                            {
                                "category_name": r["category_name"],
                                "recommended_limit": str(r["recommended_limit"]),
                                "tier": r["tier"],
                                "rationale": r["rationale"],
                            }
                            for r in recs
                        ]
                        pending_action = {
                            "action_type": "apply_recommended_budgets",
                            "summary": f"Apply {len(budgets_payload)} recommended monthly spending limits for {plan_dict['period_month']}",
                            "data": {
                                "period_month": plan_dict["period_month"],
                                "budgets": budgets_payload,
                            },
                        }
                        tool_out = {"status": "awaiting_user_confirmation", **pending_action}
                elif fn_name == "create_savings_goal":
                    try:
                        parsed_goal = CreateSavingsGoalToolArgs(**raw_args)
                        profile = _effective_profile(repo.get_or_create_profile(user_id))
                        sym = profile.currency_symbol
                        requires_confirmation = True
                        pending_action = {
                            "action_type": "create_savings_goal",
                            "summary": f"Create savings goal '{parsed_goal.name}' with target {sym}{parsed_goal.target_amount:,.2f}",
                            "data": {
                                "name": parsed_goal.name,
                                "target_amount": str(parsed_goal.target_amount),
                                "target_date": parsed_goal.target_date.isoformat() if parsed_goal.target_date else None,
                            },
                        }
                        tool_out = {"status": "awaiting_user_confirmation", **pending_action}
                    except ValidationError as exc:
                        tool_out = {"error": f"Invalid savings goal arguments: {exc}"}
                else:
                    tool_out = _execute_read_tool(fn_name, raw_args, repo, user_id, active_month)

                last_tool_result = tool_out
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "content": json.dumps(tool_out),
                    }
                )

    return (
        "I gathered your financial data; please check the pending confirmation or rephrase your question.",
        last_tool_name,
        last_tool_result,
        requires_confirmation,
        pending_action,
    )


async def handle_ai_chat(
    *,
    user_id: str,
    message: str,
    conversation_id: Optional[str],
    active_month: Optional[str],
    repo: FinanceRepository,
    settings: Settings,
) -> AIChatResponse:
    conversations = repo.list_ai_conversations(user_id)
    if conversation_id and any(c.id == conversation_id for c in conversations):
        conv_id = conversation_id
    elif conversations:
        conv_id = conversations[0].id
    else:
        conv = repo.create_ai_conversation(user_id, "Personal Accountant Session")
        conv_id = conv.id

    history = repo.list_ai_messages(user_id, conv_id)
    user_msg = repo.add_ai_message(user_id, conv_id, role="user", content=message.strip())

    if settings.llm_candidates:
        try:
            reply, tool_name, tool_result, req_conf, pending = await _run_openai_compatible_chat(
                message, history, repo, user_id, active_month, settings
            )
        except Exception as exc:
            # Graceful degradation if every configured key and fallback model is exhausted
            reply, tool_name, tool_result, req_conf, pending = _run_deterministic_fallback(
                message, repo, user_id, active_month, settings
            )
            reply = f"(All LLM keys/quotas unavailable: {type(exc).__name__}. Answered via Financial Engine.)\n\n{reply}"
    else:
        reply, tool_name, tool_result, req_conf, pending = _run_deterministic_fallback(
            message, repo, user_id, active_month, settings
        )

    assistant_msg = repo.add_ai_message(
        user_id,
        conv_id,
        role="assistant",
        content=reply,
        tool_name=tool_name,
        tool_result=tool_result,
        requires_confirmation=req_conf,
        confirmation_status="pending" if req_conf else None,
        pending_action=pending,
    )

    return AIChatResponse(
        conversation_id=conv_id,
        user_message=user_msg,
        assistant_message=assistant_msg,
        data_mutated=False,
    )


def confirm_pending_ai_action(
    *,
    user_id: str,
    message_id: str,
    decision: Literal["confirm", "reject"],
    repo: FinanceRepository,
) -> tuple[AIMessageOut, bool]:
    msg = repo.get_ai_message(user_id, message_id)
    if msg is None or not msg.requires_confirmation or msg.confirmation_status != "pending":
        raise ValueError("Pending confirmation message not found.")

    profile = repo.get_or_create_profile(user_id)
    is_demo = profile.demo_mode_enabled

    if decision == "reject":
        updated = repo.update_ai_message_confirmation(user_id, message_id, "rejected")
        assert updated is not None
        repo.add_ai_message(
            user_id,
            msg.conversation_id,
            role="assistant",
            content="Cancelled. No transaction was recorded.",
        )
        return updated, False

    if msg.pending_action and msg.pending_action.action_type == "add_transaction":
        d = msg.pending_action.data
        tx_in = TransactionCreate(
            type=d["type"],
            amount=Decimal(str(d["amount"])),
            category_name=d["category_name"],
            occurred_on=date.fromisoformat(d["occurred_on"]),
            merchant=d.get("merchant"),
            notes=d.get("notes"),
            source="ai_confirmed",
        )
        created = repo.create_transaction(user_id, tx_in, is_demo=is_demo)
        updated = repo.update_ai_message_confirmation(user_id, message_id, "confirmed")
        assert updated is not None
        _, snap = _compute_snapshot(repo, user_id)
        sym = snap.currency_symbol
        repo.add_ai_message(
            user_id,
            msg.conversation_id,
            role="assistant",
            content=(
                f"Recorded {created.type} of **{sym}{created.amount:,.2f}** under **{created.category_name}**. "
                f"Updated balance: **{sym}{snap.recorded_balance:,.2f}** | "
                f"Daily safe spend: **{sym}{snap.daily_safe_to_spend:,.2f}/day**."
            ),
            tool_name="add_transaction",
            tool_result={"transaction_id": created.id, "recorded_balance": str(snap.recorded_balance)},
        )
        return updated, True

    if msg.pending_action and msg.pending_action.action_type == "create_savings_goal":
        d = msg.pending_action.data
        goal = repo.create_savings_goal(
            user_id,
            SavingsGoalCreate(
                name=d["name"],
                target_amount=Decimal(str(d["target_amount"])),
                target_date=date.fromisoformat(d["target_date"]) if d.get("target_date") else None,
            ),
            is_demo=is_demo,
        )
        updated = repo.update_ai_message_confirmation(user_id, message_id, "confirmed")
        assert updated is not None
        repo.add_ai_message(
            user_id,
            msg.conversation_id,
            role="assistant",
            content=f"Created savings goal **{goal.name}** with target **{goal.target_amount:,.2f}**.",
        )
        return updated, True

    if msg.pending_action and msg.pending_action.action_type == "apply_recommended_budgets":
        d = msg.pending_action.data
        period_month = d["period_month"]
        items = d.get("budgets") or []
        for item in items:
            repo.create_budget(
                user_id,
                BudgetCreate(
                    category_name=item["category_name"],
                    period_month=period_month,
                    limit_amount=Decimal(str(item["recommended_limit"])),
                    notes=f"AI recommended ({item.get('tier', 'cap')}): {item.get('rationale', '')}"[:300],
                ),
                is_demo=is_demo,
            )
        updated = repo.update_ai_message_confirmation(user_id, message_id, "confirmed")
        assert updated is not None
        repo.add_ai_message(
            user_id,
            msg.conversation_id,
            role="assistant",
            content=f"Applied **{len(items)}** recommended monthly category spending limits for **{period_month}**.",
            tool_name="apply_recommended_budgets",
            tool_result={"applied_count": len(items), "period_month": period_month},
        )
        return updated, True

    raise ValueError("Unsupported pending action type.")

