from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.security import AuthenticatedUser, get_effective_user
from app.repositories.base import FinanceRepository
from app.repositories.factory import get_repository
from app.schemas.finance import TransactionCreate, TransactionOut, TransactionUpdate

router = APIRouter(prefix="/transactions", tags=["transactions"])


@router.get("", response_model=list[TransactionOut])
async def list_transactions(
    search: Optional[str] = Query(default=None),
    type: Optional[str] = Query(default=None),
    category_name: Optional[str] = Query(default=None),
    month: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[TransactionOut]:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.list_transactions(
        user.user_id,
        is_demo=profile.demo_mode_enabled,
        search=search,
        tx_type=type,
        category_name=category_name,
        month=month,
        start_date=start_date,
        end_date=end_date,
    )


@router.post("", response_model=TransactionOut, status_code=status.HTTP_201_CREATED)
async def create_transaction(
    data: TransactionCreate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> TransactionOut:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.create_transaction(user.user_id, data, is_demo=profile.demo_mode_enabled)


@router.put("/{tx_id}", response_model=TransactionOut)
async def update_transaction(
    tx_id: str,
    data: TransactionUpdate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> TransactionOut:
    profile = repo.get_or_create_profile(user.user_id)
    updated = repo.update_transaction(user.user_id, tx_id, data, is_demo=profile.demo_mode_enabled)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")
    return updated


@router.delete("/{tx_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_transaction(
    tx_id: str,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> None:
    profile = repo.get_or_create_profile(user.user_id)
    deleted = repo.delete_transaction(user.user_id, tx_id, is_demo=profile.demo_mode_enabled)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")

