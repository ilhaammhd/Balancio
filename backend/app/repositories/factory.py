from functools import lru_cache

from fastapi import Depends

from app.core.config import Settings, get_settings
from app.repositories.base import FinanceRepository
from app.repositories.local_sqlite import LocalSQLiteRepository
from app.repositories.postgres_repo import PostgresFinanceRepository


@lru_cache(maxsize=4)
def _build_repo(database_url: str, local_db_path: str) -> FinanceRepository:
    if database_url.strip():
        return PostgresFinanceRepository(database_url.strip())
    return LocalSQLiteRepository(local_db_path)


def get_repository(settings: Settings = Depends(get_settings)) -> FinanceRepository:
    """Resolve the active repository (PostgreSQL when configured, SQLite locally)."""
    effective_db_url = settings.database_url if settings.is_database_configured else ""
    return _build_repo(effective_db_url, settings.local_db_path)

