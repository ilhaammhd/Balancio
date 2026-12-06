from fastapi import APIRouter

from app.api.v1 import (
    ai,
    budgets,
    dashboard,
    finances,
    health,
    profile,
    reports,
    savings,
    transactions,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(dashboard.router)
api_router.include_router(profile.router)
api_router.include_router(transactions.router)
api_router.include_router(finances.router)
api_router.include_router(budgets.router)
api_router.include_router(savings.router)
api_router.include_router(reports.router)
api_router.include_router(ai.router)
