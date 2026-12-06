from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.security import AuthenticatedUser, get_effective_user
from app.repositories.base import FinanceRepository
from app.repositories.factory import get_repository
from app.schemas.finance import (
    SavingsContributionCreate,
    SavingsContributionOut,
    SavingsGoalCreate,
    SavingsGoalOut,
    SavingsGoalUpdate,
)

router = APIRouter(prefix="/savings", tags=["savings"])


class SavingsOverviewResponse(BaseModel):
    goals: list[SavingsGoalOut]
    contributions: list[SavingsContributionOut]


@router.get("", response_model=SavingsOverviewResponse)
async def get_savings_overview(
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> SavingsOverviewResponse:
    profile = repo.get_or_create_profile(user.user_id)
    is_demo = profile.demo_mode_enabled
    return SavingsOverviewResponse(
        goals=repo.list_savings_goals(user.user_id, is_demo=is_demo),
        contributions=repo.list_savings_contributions(user.user_id, is_demo=is_demo),
    )


@router.post("/goals", response_model=SavingsGoalOut, status_code=status.HTTP_201_CREATED)
async def create_goal(
    data: SavingsGoalCreate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> SavingsGoalOut:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.create_savings_goal(user.user_id, data, is_demo=profile.demo_mode_enabled)


@router.put("/goals/{goal_id}", response_model=SavingsGoalOut)
async def update_goal(
    goal_id: str,
    data: SavingsGoalUpdate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> SavingsGoalOut:
    profile = repo.get_or_create_profile(user.user_id)
    updated = repo.update_savings_goal(user.user_id, goal_id, data, is_demo=profile.demo_mode_enabled)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Savings goal not found.")
    return updated


@router.delete("/goals/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_goal(
    goal_id: str,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> None:
    profile = repo.get_or_create_profile(user.user_id)
    deleted = repo.delete_savings_goal(user.user_id, goal_id, is_demo=profile.demo_mode_enabled)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Savings goal not found.")


@router.post("/contributions", response_model=SavingsContributionOut, status_code=status.HTTP_201_CREATED)
async def create_contribution(
    data: SavingsContributionCreate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> SavingsContributionOut:
    profile = repo.get_or_create_profile(user.user_id)
    created = repo.create_savings_contribution(user.user_id, data, is_demo=profile.demo_mode_enabled)
    if created is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Savings goal not found.")
    return created

