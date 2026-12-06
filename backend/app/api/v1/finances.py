from fastapi import APIRouter, Depends, HTTPException, status

from app.core.security import AuthenticatedUser, get_effective_user
from app.repositories.base import FinanceRepository
from app.repositories.factory import get_repository
from app.schemas.finance import (
    CommitmentCreate,
    CommitmentOut,
    CommitmentPayRequest,
    CommitmentUpdate,
    IncomeRecordCreate,
    IncomeRecordOut,
)

router = APIRouter(tags=["finances"])


@router.get("/income", response_model=list[IncomeRecordOut])
async def list_income(
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[IncomeRecordOut]:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.list_income_records(user.user_id, is_demo=profile.demo_mode_enabled)


@router.post("/income", response_model=IncomeRecordOut, status_code=status.HTTP_201_CREATED)
async def create_income(
    data: IncomeRecordCreate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> IncomeRecordOut:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.create_income_record(user.user_id, data, is_demo=profile.demo_mode_enabled)


@router.get("/commitments", response_model=list[CommitmentOut])
async def list_commitments(
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[CommitmentOut]:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.list_commitments(user.user_id, is_demo=profile.demo_mode_enabled)


@router.post("/commitments", response_model=CommitmentOut, status_code=status.HTTP_201_CREATED)
async def create_commitment(
    data: CommitmentCreate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> CommitmentOut:
    profile = repo.get_or_create_profile(user.user_id)
    return repo.create_commitment(user.user_id, data, is_demo=profile.demo_mode_enabled)


@router.put("/commitments/{commitment_id}", response_model=CommitmentOut)
async def update_commitment(
    commitment_id: str,
    data: CommitmentUpdate,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> CommitmentOut:
    profile = repo.get_or_create_profile(user.user_id)
    updated = repo.update_commitment(
        user.user_id, commitment_id, data, is_demo=profile.demo_mode_enabled
    )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Commitment not found.")
    return updated


@router.post("/commitments/{commitment_id}/pay", response_model=CommitmentOut)
async def pay_commitment(
    commitment_id: str,
    req: CommitmentPayRequest,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> CommitmentOut:
    profile = repo.get_or_create_profile(user.user_id)
    paid = repo.pay_commitment(
        user.user_id, commitment_id, req, is_demo=profile.demo_mode_enabled
    )
    if paid is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Commitment not found.")
    return paid


@router.delete("/commitments/{commitment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_commitment(
    commitment_id: str,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> None:
    profile = repo.get_or_create_profile(user.user_id)
    deleted = repo.delete_commitment(user.user_id, commitment_id, is_demo=profile.demo_mode_enabled)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Commitment not found.")

