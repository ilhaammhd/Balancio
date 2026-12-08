from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.security import AuthenticatedUser, get_effective_user
from app.repositories.base import FinanceRepository
from app.repositories.factory import get_repository
from app.schemas.finance import (
    CategoryCreate,
    CategoryOut,
    OnboardingPayload,
    ProfileOut,
    ProfileUpdate,
)

router = APIRouter(tags=["profile"])


class DemoToggleRequest(BaseModel):
    enabled: bool


@router.get("/profile", response_model=ProfileOut)
async def get_profile(
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> ProfileOut:
    return repo.get_or_create_profile(user.user_id)


@router.put("/profile", response_model=ProfileOut)
async def update_profile(
    data: ProfileUpdate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> ProfileOut:
    return repo.update_profile(user.user_id, data)


@router.post("/onboarding", response_model=ProfileOut)
async def complete_onboarding(
    payload: OnboardingPayload,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> ProfileOut:
    return repo.complete_onboarding(user.user_id, payload)


@router.post("/demo/toggle", response_model=ProfileOut)
async def toggle_demo(
    body: DemoToggleRequest,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> ProfileOut:
    return repo.toggle_demo_mode(user.user_id, body.enabled)


@router.post("/demo/reset", response_model=ProfileOut)
async def reset_demo(
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> ProfileOut:
    repo.reset_demo_data(user.user_id)
    return repo.toggle_demo_mode(user.user_id, True)


@router.get("/categories", response_model=list[CategoryOut])
async def list_categories(
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[CategoryOut]:
    return repo.list_categories(user.user_id)


@router.post("/categories", response_model=CategoryOut, status_code=201)
async def create_category(
    data: CategoryCreate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> CategoryOut:
    try:
        return repo.create_category(user.user_id, data)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

