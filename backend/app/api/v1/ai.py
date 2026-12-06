from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.config import Settings, get_settings
from app.core.security import AuthenticatedUser, get_effective_user
from app.repositories.base import FinanceRepository
from app.repositories.factory import get_repository
from app.schemas.finance import (
    AIChatRequest,
    AIChatResponse,
    AIConversationOut,
    AIMessageOut,
    AIStatusResponse,
)
from app.services.ai_accountant import (
    confirm_pending_ai_action,
    get_ai_status,
    handle_ai_chat,
)

router = APIRouter(prefix="/ai", tags=["ai"])


class ConfirmActionRequest(BaseModel):
    decision: Literal["confirm", "reject"]


class ConfirmActionResponse(BaseModel):
    message: AIMessageOut
    data_mutated: bool


@router.get("/status", response_model=AIStatusResponse)
async def ai_status(settings: Settings = Depends(get_settings)) -> AIStatusResponse:
    return get_ai_status(settings)


@router.get("/conversations", response_model=list[AIConversationOut])
async def list_conversations(
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[AIConversationOut]:
    return repo.list_ai_conversations(user.user_id)


@router.get("/conversations/{conversation_id}/messages", response_model=list[AIMessageOut])
async def list_messages(
    conversation_id: str,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> list[AIMessageOut]:
    return repo.list_ai_messages(user.user_id, conversation_id)


@router.post("/chat", response_model=AIChatResponse)
async def chat(
    req: AIChatRequest,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
    settings: Settings = Depends(get_settings),
) -> AIChatResponse:
    return await handle_ai_chat(
        user_id=user.user_id,
        message=req.message,
        conversation_id=req.conversation_id,
        active_month=req.active_month,
        repo=repo,
        settings=settings,
    )


@router.post("/confirm/{message_id}", response_model=ConfirmActionResponse)
async def confirm_action(
    message_id: str,
    body: ConfirmActionRequest,
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> ConfirmActionResponse:
    try:
        updated, mutated = confirm_pending_ai_action(
            user_id=user.user_id,
            message_id=message_id,
            decision=body.decision,
            repo=repo,
        )
        return ConfirmActionResponse(message=updated, data_mutated=mutated)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

