import asyncio
from pathlib import Path
from typing import Any

import httpx

from app.core.config import GEMINI_OPENAI_BASE_URL, Settings
from app.repositories.local_sqlite import LocalSQLiteRepository
from app.services.ai_accountant import (
    get_ai_status,
    handle_ai_chat,
    reset_llm_key_health,
)


def _make_response(
    status_code: int,
    json_body: dict[str, Any],
    url: str = f"{GEMINI_OPENAI_BASE_URL}/chat/completions",
    headers: dict[str, str] | None = None,
) -> httpx.Response:
    req = httpx.Request("POST", url)
    return httpx.Response(status_code, json=json_body, headers=headers or {}, request=req)


def test_gemini_multi_key_parsing_and_candidate_order() -> None:
    reset_llm_key_health()
    settings = Settings(
        _env_file=None,
        llm_provider="gemini",
        llm_model="gemini-2.5-flash",
        gemini_api_keys="your-placeholder-key, AIzaKeyOne, 'AIzaKeyTwo', AIzaKeyOne",
        gemini_fallback_models="gemini-2.5-flash-lite,gemini-2.0-flash",
    )

    assert settings.is_ai_configured is True
    assert settings.configured_llm_key_count == 2

    candidates = settings.llm_candidates
    # 3 models x 2 keys = 6 ordered slots, rotating keys first on primary model
    assert [(c.model, c.api_key, c.key_slot) for c in candidates] == [
        ("gemini-2.5-flash", "AIzaKeyOne", 1),
        ("gemini-2.5-flash", "AIzaKeyTwo", 2),
        ("gemini-2.5-flash-lite", "AIzaKeyOne", 1),
        ("gemini-2.5-flash-lite", "AIzaKeyTwo", 2),
        ("gemini-2.0-flash", "AIzaKeyOne", 1),
        ("gemini-2.0-flash", "AIzaKeyTwo", 2),
    ]

    status = get_ai_status(settings)
    assert status.llm_configured is True
    assert status.total_keys == 2
    assert status.active_keys == 2
    assert "AIzaKeyOne" not in status.message
    assert "AIzaKeyTwo" not in status.message


def test_dead_key_and_rate_limit_automatic_failover(tmp_path: Path, monkeypatch) -> None:
    reset_llm_key_health()
    repo = LocalSQLiteRepository(str(tmp_path / "failover.db"))
    settings = Settings(
        _env_file=None,
        llm_provider="gemini",
        llm_model="gemini-2.5-flash",
        gemini_api_keys="AIzaDeadKey1,AIzaRateLimitedKey2,AIzaWorkingKey3",
        gemini_fallback_models="gemini-2.5-flash-lite",
    )

    attempted_calls: list[tuple[str, str]] = []

    async def fake_post(self, url: str, *, headers: dict[str, str], json: dict[str, Any], **kwargs) -> httpx.Response:
        token = headers["Authorization"].removeprefix("Bearer ")
        model = json["model"]
        attempted_calls.append((token, model))

        if token == "AIzaDeadKey1":
            # Google AI Studio returns 400 API_KEY_INVALID for bad/revoked keys
            return _make_response(
                400,
                {"error": {"message": "API key not valid. Please pass a valid API key.", "reason": "API_KEY_INVALID"}},
                url=url,
            )
        if token == "AIzaRateLimitedKey2" and model == "gemini-2.5-flash":
            return _make_response(
                429,
                {"error": {"message": "Resource has been exhausted (e.g. check quota)."}},
                url=url,
                headers={"Retry-After": "60"},
            )
        return _make_response(
            200,
            {"choices": [{"message": {"role": "assistant", "content": "Answered via healthy backup key #3!"}}]},
            url=url,
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    # First chat: Key 1 dies (400 API_KEY_INVALID) -> Key 2 hits 429 -> Key 3 succeeds!
    res1 = asyncio.run(
        handle_ai_chat(
            user_id="user-failover",
            message="Hello accountant",
            conversation_id=None,
            active_month=None,
            repo=repo,
            settings=settings,
        )
    )
    assert res1.assistant_message.content == "Answered via healthy backup key #3!"
    assert attempted_calls == [
        ("AIzaDeadKey1", "gemini-2.5-flash"),
        ("AIzaRateLimitedKey2", "gemini-2.5-flash"),
        ("AIzaWorkingKey3", "gemini-2.5-flash"),
    ]

    # Status now reflects 2 of 3 keys healthy (dead key excluded)
    st = get_ai_status(settings)
    assert st.total_keys == 3
    assert st.active_keys == 2

    # Second chat right after: Dead key 1 AND cooling-down (Key 2, gemini-2.5-flash) are skipped immediately!
    attempted_calls.clear()
    res2 = asyncio.run(
        handle_ai_chat(
            user_id="user-failover",
            message="Follow-up question",
            conversation_id=res1.conversation_id,
            active_month=None,
            repo=repo,
            settings=settings,
        )
    )
    assert res2.assistant_message.content == "Answered via healthy backup key #3!"
    assert attempted_calls == [("AIzaWorkingKey3", "gemini-2.5-flash")]


def test_model_failover_and_mid_tool_loop_rotation(tmp_path: Path, monkeypatch) -> None:
    reset_llm_key_health()
    repo = LocalSQLiteRepository(str(tmp_path / "tool_failover.db"))
    settings = Settings(
        _env_file=None,
        llm_provider="gemini",
        llm_model="gemini-2.5-flash",
        gemini_api_keys="AIzaKeyA,AIzaKeyB",
        gemini_fallback_models="gemini-2.5-flash-lite",
    )

    call_log: list[tuple[str, str, int]] = []

    async def fake_post(self, url: str, *, headers: dict[str, str], json: dict[str, Any], **kwargs) -> httpx.Response:
        token = headers["Authorization"].removeprefix("Bearer ")
        model = json["model"]
        msg_count = len(json["messages"])
        call_log.append((token, model, msg_count))

        # Turn 1 (no tool output yet): KeyA succeeds and requests get_financial_summary tool
        has_tool_msg = any(m.get("role") == "tool" for m in json["messages"])
        if not has_tool_msg:
            return _make_response(
                200,
                {
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "",
                                "tool_calls": [
                                    {
                                        "id": "call_1",
                                        "type": "function",
                                        "function": {"name": "get_financial_summary", "arguments": "{}"},
                                    }
                                ],
                            }
                        }
                    ]
                },
                url=url,
            )

        # Turn 2 (after tool result): Both keys hit 429 on primary model, so it fails over to gemini-2.5-flash-lite!
        if model == "gemini-2.5-flash":
            return _make_response(429, {"error": {"message": "Quota exceeded"}}, url=url)

        return _make_response(
            200,
            {"choices": [{"message": {"role": "assistant", "content": "Your recorded balance is ₹0.00."}}]},
            url=url,
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    res = asyncio.run(
        handle_ai_chat(
            user_id="user-tool",
            message="What is my summary?",
            conversation_id=None,
            active_month=None,
            repo=repo,
            settings=settings,
        )
    )
    assert res.assistant_message.tool_name == "get_financial_summary"
    assert "₹0.00" in res.assistant_message.content
    assert [(k, m) for k, m, _ in call_log] == [
        ("AIzaKeyA", "gemini-2.5-flash"),
        ("AIzaKeyA", "gemini-2.5-flash"),
        ("AIzaKeyB", "gemini-2.5-flash"),
        ("AIzaKeyA", "gemini-2.5-flash-lite"),
    ]


def test_all_keys_exhausted_falls_back_to_deterministic_engine(tmp_path: Path, monkeypatch) -> None:
    reset_llm_key_health()
    repo = LocalSQLiteRepository(str(tmp_path / "exhausted.db"))
    settings = Settings(
        _env_file=None,
        llm_provider="gemini",
        llm_model="gemini-2.5-flash",
        gemini_api_keys="AIzaBad1,AIzaBad2",
        gemini_fallback_models="",
    )

    async def always_401(self, url: str, **kwargs) -> httpx.Response:
        return _make_response(401, {"error": {"message": "Unauthorized"}}, url=url)

    monkeypatch.setattr(httpx.AsyncClient, "post", always_401)

    res = asyncio.run(
        handle_ai_chat(
            user_id="user-exhausted",
            message="How much can I spend today?",
            conversation_id=None,
            active_month=None,
            repo=repo,
            settings=settings,
        )
    )
    assert "LLMFailoverExhaustedError" in res.assistant_message.content
    assert "AIzaBad1" not in res.assistant_message.content
    assert "AIzaBad2" not in res.assistant_message.content
    assert res.assistant_message.tool_name == "calculate_safe_spending"
