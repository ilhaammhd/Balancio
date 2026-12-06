from fastapi import APIRouter, Depends

from app.core.config import Settings, get_settings
from app.schemas.common import HealthResponse

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse, summary="Service health and integration status")
async def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return operational status and boolean integration flags without leaking secrets."""
    return HealthResponse(
        status="ok",
        app_name=settings.app_name,
        version=settings.app_version,
        environment=settings.app_env,
        default_currency=settings.default_currency,
        default_currency_symbol=settings.default_currency_symbol,
        integrations={
            "database_configured": settings.is_database_configured,
            "supabase_configured": settings.is_supabase_configured,
            "ai_configured": settings.is_ai_configured,
        },
    )

