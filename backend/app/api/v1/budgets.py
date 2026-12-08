from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.security import AuthenticatedUser, get_effective_user
from app.repositories.base import FinanceRepository
from app.repositories.factory import get_repository
from app.schemas.finance import (
    ApplyBudgetRecommendationsRequest,
    BudgetCreate,
    BudgetOut,
    BudgetStatusItem,
    BudgetUpdate,
    SmartFinancialPlanResponse,
)
from app.services.ai_accountant import _effective_profile
from app.services.financial_engine import (
    calculate_financial_snapshot,
    generate_spending_and_investment_plan,
)

router = APIRouter(prefix="/budgets", tags=["budgets"])


@router.get("/recommendations", response_model=SmartFinancialPlanResponse)
async def get_budget_and_investment_recommendations(
    month: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> SmartFinancialPlanResponse:
    raw_profile = repo.get_or_create_profile(user.user_id)
    profile = _effective_profile(raw_profile)
    is_demo = raw_profile.demo_mode_enabled
    txs = repo.list_transactions(user.user_id, is_demo=is_demo)
    commitments = repo.list_commitments(user.user_id, is_demo=is_demo)
    budgets = repo.list_budgets(user.user_id, is_demo=is_demo)
    goals = repo.list_savings_goals(user.user_id, is_demo=is_demo)
    contribs = repo.list_savings_contributions(user.user_id, is_demo=is_demo)
    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=txs,
        commitments=commitments,
        budgets=budgets,
        savings_goals=goals,
        savings_contributions=contribs,
        as_of_date=date.today(),
        period_month_str=month,
    )
    return generate_spending_and_investment_plan(
        profile=profile,
        snapshot=snap,
        transactions=txs,
        commitments=commitments,
        budgets=budgets,
    )


@router.post("/recommendations/apply", response_model=list[BudgetOut])
async def apply_budget_recommendations(
    body: ApplyBudgetRecommendationsRequest,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[BudgetOut]:
    raw_profile = repo.get_or_create_profile(user.user_id)
    profile = _effective_profile(raw_profile)
    is_demo = raw_profile.demo_mode_enabled
    txs = repo.list_transactions(user.user_id, is_demo=is_demo)
    commitments = repo.list_commitments(user.user_id, is_demo=is_demo)
    budgets = repo.list_budgets(user.user_id, is_demo=is_demo)
    goals = repo.list_savings_goals(user.user_id, is_demo=is_demo)
    contribs = repo.list_savings_contributions(user.user_id, is_demo=is_demo)
    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=txs,
        commitments=commitments,
        budgets=budgets,
        savings_goals=goals,
        savings_contributions=contribs,
        as_of_date=date.today(),
        period_month_str=body.period_month,
    )
    plan = generate_spending_and_investment_plan(
        profile=profile,
        snapshot=snap,
        transactions=txs,
        commitments=commitments,
        budgets=budgets,
    )
    wanted = (
        {c.strip().lower() for c in body.categories if c.strip()}
        if body.categories
        else None
    )
    applied: list[BudgetOut] = []
    for rec in plan.category_recommendations:
        if wanted is not None and rec.category_name.strip().lower() not in wanted:
            continue
        created = repo.create_budget(
            user.user_id,
            BudgetCreate(
                category_name=rec.category_name,
                period_month=plan.period_month,
                limit_amount=rec.recommended_limit,
                notes=f"AI recommended ({rec.tier}): {rec.rationale}"[:300],
            ),
            is_demo=is_demo,
        )
        applied.append(created)
    return applied


@router.get("", response_model=list[BudgetOut])
async def list_budgets(
    month: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[BudgetOut]:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.list_budgets(user.user_id, is_demo=profile.demo_mode_enabled, month=month)


@router.get("/status", response_model=list[BudgetStatusItem])
async def get_budget_statuses(
    month: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[BudgetStatusItem]:
    raw_profile = repo.get_or_create_profile(user.user_id)
    profile = _effective_profile(raw_profile)
    is_demo = raw_profile.demo_mode_enabled
    snap = calculate_financial_snapshot(
        profile=profile,
        transactions=repo.list_transactions(user.user_id, is_demo=is_demo),
        commitments=repo.list_commitments(user.user_id, is_demo=is_demo),
        budgets=repo.list_budgets(user.user_id, is_demo=is_demo),
        savings_goals=repo.list_savings_goals(user.user_id, is_demo=is_demo),
        savings_contributions=repo.list_savings_contributions(user.user_id, is_demo=is_demo),
        as_of_date=date.today(),
        period_month_str=month,
    )
    return snap.budget_statuses


@router.post("", response_model=BudgetOut, status_code=status.HTTP_201_CREATED)
async def create_budget(
    data: BudgetCreate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> BudgetOut:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.create_budget(user.user_id, data, is_demo=profile.demo_mode_enabled)


@router.put("/{budget_id}", response_model=BudgetOut)
async def update_budget(
    budget_id: str,
    data: BudgetUpdate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> BudgetOut:
    profile = repo.get_or_create_profile(user.user_id)
    updated = repo.update_budget(user.user_id, budget_id, data, is_demo=profile.demo_mode_enabled)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Budget not found.")
    return updated


@router.delete("/{budget_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_budget(
    budget_id: str,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> None:
    profile = repo.get_or_create_profile(user.user_id)
    deleted = repo.delete_budget(user.user_id, budget_id, is_demo=profile.demo_mode_enabled)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Budget not found.")

