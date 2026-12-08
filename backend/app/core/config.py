from dataclasses import dataclass
from functools import lru_cache
import re
from pathlib import Path
from typing import Literal

from pydantic import Field, computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV_PATH = Path(__file__).resolve().parents[3] / ".env"
GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"
OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1"

_PLACEHOLDER_PREFIXES = ("your-", "<your", "paste-", "replace-", "example-")
_PLACEHOLDER_EXACT = {"sk-...", "aiza...", "none", "null", "changeme"}


def parse_csv_items(raw: str) -> list[str]:
    """Split a comma/semicolon/newline-separated string into unique stripped items."""
    if not raw or not raw.strip():
        return []
    seen: set[str] = set()
    items: list[str] = []
    for part in re.split(r"[,;\n]+", raw):
        cleaned = part.strip().strip("\"'").strip()
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        items.append(cleaned)
    return items


def parse_api_keys(*raw_sources: str) -> list[str]:
    """Extract ordered, deduplicated, non-placeholder API keys across one or more env strings."""
    seen: set[str] = set()
    keys: list[str] = []
    for src in raw_sources:
        for candidate in parse_csv_items(src):
            lower = candidate.lower()
            if lower in _PLACEHOLDER_EXACT or lower.startswith(_PLACEHOLDER_PREFIXES):
                continue
            if candidate not in seen:
                seen.add(candidate)
                keys.append(candidate)
    return keys


@dataclass(frozen=True)
class LLMCandidate:
    """Single (provider, endpoint, model, key) slot in the automatic failover chain."""

    provider: str
    base_url: str
    model: str
    api_key: str
    key_slot: int


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=(".env", str(ROOT_ENV_PATH)),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "test", "production"] = "development"
    app_name: str = "Personal Accountant"
    app_version: str = "0.1.0"
    default_currency: str = "INR"
    default_currency_symbol: str = "₹"

    backend_host: str = "0.0.0.0"
    backend_port: int = 8000
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    local_db_path: str = str(Path(__file__).resolve().parents[2] / "data" / "personal_accountant.db")

    # Database & Supabase (backend-only)
    database_url: str = ""
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""

    # AI Accountant LLM configuration (backend-only, multi-key failover ready)
    llm_provider: Literal["openai", "anthropic", "gemini", "openai_compatible"] = "gemini"
    llm_model: str = "gemini-2.5-flash"
    llm_api_key: str = ""
    llm_api_keys: str = ""
    llm_base_url: str = ""
    llm_fallback_models: str = ""
    gemini_api_key: str = ""
    gemini_api_keys: str = ""
    gemini_fallback_models: str = "gemini-2.5-flash-lite,gemini-2.0-flash"
    llm_timeout_seconds: int = Field(default=30, ge=5, le=120)
    llm_key_cooldown_seconds: int = Field(default=60, ge=5, le=3600)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @computed_field  # type: ignore[prop-decorator]
    @property
    def is_supabase_configured(self) -> bool:
        return bool(
            parse_api_keys(self.supabase_url) and parse_api_keys(self.supabase_anon_key)
        )

    @computed_field  # type: ignore[prop-decorator]
    @property
    def is_database_configured(self) -> bool:
        db = self.database_url.strip()
        return bool(db and "your-project-ref" not in db and "your-db-password" not in db)

    @property
    def llm_candidates(self) -> list[LLMCandidate]:
        """
        Ordered automatic failover chain of (provider, base_url, model, api_key) slots.

        Rotates across all configured keys on the primary model first so a dead or
        rate-limited key immediately hands off to the next healthy key, then falls
        back across secondary free-tier models if every key hits per-model quota.
        """
        candidates: list[LLMCandidate] = []

        if self.llm_provider == "gemini":
            g_keys = parse_api_keys(
                self.gemini_api_keys,
                self.gemini_api_key,
                self.llm_api_keys,
                self.llm_api_key,
            )
            if not g_keys:
                return []
            base_url = self.llm_base_url.strip() or GEMINI_OPENAI_BASE_URL
            raw_primary = self.llm_model.strip() or "gemini-2.5-flash"
            primary_model = (
                "gemini-2.5-flash" if raw_primary.startswith("gpt-") else raw_primary
            )
            fb_source = (
                self.llm_fallback_models
                if self.llm_fallback_models.strip()
                else self.gemini_fallback_models
            )
            models = [primary_model] + [
                m for m in parse_csv_items(fb_source) if m != primary_model
            ]
            for model in models:
                for idx, key in enumerate(g_keys, start=1):
                    candidates.append(
                        LLMCandidate(
                            provider="gemini",
                            base_url=base_url,
                            model=model,
                            api_key=key,
                            key_slot=idx,
                        )
                    )
            return candidates

        if self.llm_provider in ("openai", "openai_compatible"):
            primary_keys = parse_api_keys(self.llm_api_keys, self.llm_api_key)
            if primary_keys:
                base_url = self.llm_base_url.strip() or OPENAI_DEFAULT_BASE_URL
                primary_model = self.llm_model.strip() or "gpt-4o-mini"
                models = [primary_model] + [
                    m for m in parse_csv_items(self.llm_fallback_models) if m != primary_model
                ]
                for model in models:
                    for idx, key in enumerate(primary_keys, start=1):
                        candidates.append(
                            LLMCandidate(
                                provider=self.llm_provider,
                                base_url=base_url,
                                model=model,
                                api_key=key,
                                key_slot=idx,
                            )
                        )

        # Automatic Gemini free-tier backup pool whenever GEMINI_API_KEY(S) are also provided
        backup_gemini_keys = parse_api_keys(self.gemini_api_keys, self.gemini_api_key)
        if backup_gemini_keys:
            g_models = ["gemini-2.5-flash"] + [
                m
                for m in parse_csv_items(self.gemini_fallback_models)
                if m != "gemini-2.5-flash"
            ]
            for model in g_models:
                for idx, key in enumerate(backup_gemini_keys, start=1):
                    candidates.append(
                        LLMCandidate(
                            provider="gemini",
                            base_url=GEMINI_OPENAI_BASE_URL,
                            model=model,
                            api_key=key,
                            key_slot=idx,
                        )
                    )

        return candidates

    @computed_field  # type: ignore[prop-decorator]
    @property
    def configured_llm_key_count(self) -> int:
        return len({c.api_key for c in self.llm_candidates})

    @computed_field  # type: ignore[prop-decorator]
    @property
    def is_ai_configured(self) -> bool:
        return len(self.llm_candidates) > 0


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()

