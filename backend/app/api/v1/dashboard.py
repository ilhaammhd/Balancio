from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query

from app.core.config import Settings, get_settings
from app.core.security import AuthenticatedUser, get_effective_user
from app.repositories.base import FinanceRepository
from app.repositories.factory import get_repository
from app.schemas.finance import DashboardResponse
from app.services.ai_accountant import _effective_profile
from app.services.financial_engine import calculate_financial_snapshot

router = APIRouter(tags=["dashboard"])


@router.get("/dashboard", response_model=DashboardResponse)
async def get_dashboard(
    month: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
    settings: Settings = Depends(get_settings),
) -> DashboardResponse:
    raw_profile = repo.get_or_create_profile(user.user_id)
    profile = _effective_profile(raw_profile)
    is_demo = raw_profile.demo_mode_enabled

    txs = repo.list_transactions(user.user_id, is_demo=is_demo)
    commitments = repo.list_commitments(user.user_id, is_demo=is_demo)
    budgets = repo.list_budgets(user.user_id, is_demo=is_demo)
    goals = repo.list_savings_goals(user.user_id, is_demo=is_demo)
    contributions = repo.list_savings_contributions(user.user_id, is_demo=is_demo)

    snapshot = calculate_financial_snapshot(
        profile=profile,
        transactions=txs,
        commitments=commitments,
        budgets=budgets,
        savings_goals=goals,
        savings_contributions=contributions,
        as_of_date=date.today(),
        period_month_str=month,
    )

    real_txs = repo.list_transactions(user.user_id, is_demo=False) if is_demo else txs
    has_real_records = (
        len(real_txs) > 0
        or raw_profile.onboarding_completed
        or raw_profile.starting_balance != 0
    )

    upcoming_commitments = [c for c in commitments if c.status == "upcoming"][:5]

    return DashboardResponse(
        profile=profile,
        snapshot=snapshot,
        recent_transactions=txs[:8],
        upcoming_commitments=upcoming_commitments,
        savings_goals=goals,
        has_real_records=has_real_records,
        ai_configured=settings.is_ai_configured,
    )

