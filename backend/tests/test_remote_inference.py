import json
from dataclasses import replace

import httpx
import pytest
from test_gateway import (
    CHAT,
    CHAT_PATH,
    MODEL_DELTA,
    MODEL_DONE,
    STATUS_PATH,
    PausedGeneration,
    events,
    gateway_client,
)

from app.core.settings import Settings
from app.main import create_app

pytestmark = [pytest.mark.anyio, pytest.mark.parametrize("anyio_backend", ["asyncio"])]

INFERENCE_URL = "https://inference.example.invalid/v1"
PROJECT_URL = "https://project.example.invalid"
APP_ORIGIN = "https://app.example.invalid"
MODEL = "approved-model"
BUDGET_SECRET = "unit_budget_value".ljust(32, "_")
HEADERS = {"Origin": APP_ORIGIN, "Authorization": "Bearer fixture-session"}
SETTINGS = Settings(
    environment="staging",
    enabled=True,
    provider="remote",
    allowed_origins=(APP_ORIGIN,),
    supabase_url=PROJECT_URL,
    supabase_key="fixture-publishable",
    llm_base_url=INFERENCE_URL,
    llm_api_key="fixture-provider",
    remote_model=MODEL,
    remote_allowlist=(INFERENCE_URL,),
    ai_budget_secret=BUDGET_SECRET,
)
CAPABILITIES = {
    "ready": True,
    "model": MODEL,
    "context_size": 4096,
    "input_token_count": True,
    "streaming": True,
    "structured_output": True,
}
COPY_PATH = "/api/v1/ai/programs/draft"
COPY = {"facts": ["가까운 공원에서 만나요", "초보자도 함께해요"]}


class RemoteStub:
    def __init__(self) -> None:
        self.calls: list[str] = []
        self.capabilities = CAPABILITIES.copy()
        self.generation: list[dict] = []
        self.token_checks: list[dict] = []
        self.input_tokens = 32
        self.budget_counts: dict[str, int] = {}
        self.budget_status = 200
        self.redirect = False
        self.paused: PausedGeneration | None = None

    async def respond(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.calls.append(path)
        if request.url.host == "project.example.invalid":
            assert request.headers["Authorization"].startswith("Bearer fixture-session")
            assert request.headers["apikey"] == "fixture-publishable"
            if path == "/auth/v1/user":
                return httpx.Response(200, json={"id": request.headers["Authorization"][-2:]})
            if path == "/rest/v1/rpc/pilot_ai_reserve":
                assert request.headers["x-dongne-ai-budget"] == BUDGET_SECRET
                limits = json.loads(request.content)
                actor = request.headers["Authorization"]
                if self.budget_status != 200:
                    return httpx.Response(self.budget_status)
                if self.budget_counts.get(actor, 0) >= limits["user_minute"]:
                    return httpx.Response(200, json=60)
                if sum(self.budget_counts.values()) >= limits["all_day"]:
                    return httpx.Response(200, json=3600)
                self.budget_counts[actor] = self.budget_counts.get(actor, 0) + 1
                return httpx.Response(200, json=0)
            assert path == "/rest/v1/rpc/can_draft_experience"
            return httpx.Response(200, json=True)
        assert request.url.host == "inference.example.invalid"
        assert request.url.scheme == "https"
        assert request.headers["Authorization"] == "Bearer fixture-provider"
        assert "apikey" not in request.headers
        if path == "/v1/inference/capabilities":
            if self.redirect:
                return httpx.Response(302, headers={"Location": "https://other.example.invalid/"})
            return httpx.Response(200, json=self.capabilities)
        body = json.loads(request.content)
        assert body["model"] == MODEL
        assert "fixture-session" not in request.content.decode()
        if path == "/v1/inference/input-tokens":
            assert set(body) <= {"model", "messages", "response_format"}
            self.token_checks.append(body)
            return httpx.Response(200, json={"model": MODEL, "input_tokens": self.input_tokens})
        assert path == "/v1/chat/completions"
        assert body["max_tokens"] == SETTINGS.max_output_tokens
        assert "cache_prompt" not in body
        self.generation.append(body)
        if body["stream"]:
            headers = {"Content-Type": "text/event-stream"}
            if self.paused:
                return httpx.Response(200, stream=self.paused, headers=headers)
            return httpx.Response(200, content=MODEL_DELTA + MODEL_DONE, headers=headers)
        assert body["response_format"]["type"] == "json_schema"
        schema = body["response_format"]["json_schema"]["schema"]
        assert schema["additionalProperties"] is False
        assert schema["properties"]["description"]["type"] == "array"
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {"content": '{"description":[0],"requirements":[1]}'},
                        "finish_reason": "stop",
                    }
                ]
            },
        )


async def test_remote_streaming_and_schema_contract() -> None:
    provider = RemoteStub()
    async with gateway_client(
        create_app(SETTINGS, transport=httpx.MockTransport(provider.respond))
    ) as client:
        assert (await client.get("/health")).json()["model"] == "configured"
        assert provider.calls == []
        assert (await client.get(STATUS_PATH, headers=HEADERS)).json() == {"ready": True}
        chat = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert events(chat)[-1] == {"type": "done"}
        copy = await client.post(COPY_PATH, headers=HEADERS, json=COPY)
        assert copy.json() == {"description": COPY["facts"][0], "requirements": COPY["facts"][1]}
    assert len(provider.generation) == 2
    assert "response_format" not in provider.token_checks[0]
    assert provider.token_checks[1]["response_format"] == provider.generation[1]["response_format"]


async def test_remote_capabilities_failure_and_context_overflow() -> None:
    provider = RemoteStub()
    async with gateway_client(
        create_app(SETTINGS, transport=httpx.MockTransport(provider.respond))
    ) as client:
        provider.input_tokens = 3585
        assert (await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)).status_code == 413
        provider.input_tokens = 32
        provider.capabilities["structured_output"] = False
        copy = await client.post(COPY_PATH, headers=HEADERS, json=COPY)
        assert copy.json() == {"description": "", "requirements": ""}
        provider.capabilities["input_token_count"] = False
        assert (await client.get(STATUS_PATH, headers=HEADERS)).json() == {"ready": False}
        assert (await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)).status_code == 503
        provider.redirect = True
        assert (await client.get(STATUS_PATH, headers=HEADERS)).json() == {"ready": False}
    assert not provider.generation


async def test_remote_stream_timeout_closes_connection() -> None:
    provider = RemoteStub()
    provider.paused = PausedGeneration()
    async with gateway_client(
        create_app(
            replace(SETTINGS, request_timeout_seconds=0.05),
            transport=httpx.MockTransport(provider.respond),
        )
    ) as client:
        response = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert events(response)[-1]["type"] == "error"
        assert provider.paused.closed.is_set()
        provider.paused = None
        assert events(await client.post(CHAT_PATH, headers=HEADERS, json=CHAT))[-1] == {
            "type": "done"
        }


async def test_remote_rate_budget_spans_accounts_and_features() -> None:
    provider = RemoteStub()
    settings = replace(
        SETTINGS, requests_per_user_minute=1, requests_per_minute=3, remote_requests_per_day=2
    )
    async with gateway_client(
        create_app(settings, transport=httpx.MockTransport(provider.respond))
    ) as client:
        assert (await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)).status_code == 200
        assert (await client.post(COPY_PATH, headers=HEADERS, json=COPY)).status_code == 429
        second = {**HEADERS, "Authorization": "Bearer fixture-session-2"}
        assert (await client.post(COPY_PATH, headers=second, json=COPY)).status_code == 200
        third = {**HEADERS, "Authorization": "Bearer fixture-session-3"}
        response = await client.post(CHAT_PATH, headers=third, json=CHAT)
        assert response.status_code == 429
        assert int(response.headers["retry-after"]) > 60
    assert len(provider.generation) == 2


async def test_shared_budget_unavailable_prevents_generation() -> None:
    provider = RemoteStub()
    provider.budget_status = 503
    async with gateway_client(
        create_app(SETTINGS, transport=httpx.MockTransport(provider.respond))
    ) as client:
        response = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert response.status_code == 503
    assert not provider.generation


async def test_production_disables_all_calls_even_when_ai_enabled() -> None:
    provider = RemoteStub()
    app = create_app(
        replace(SETTINGS, environment="production"), transport=httpx.MockTransport(provider.respond)
    )
    async with gateway_client(app) as client:
        assert (await client.get("/health")).json() == {"status": "ok", "model": "disabled"}
        for path in (
            CHAT_PATH,
            COPY_PATH,
            "/api/v1/ai/intents/interpret",
            "/api/v1/ai/participants/interpret",
        ):
            assert (await client.post(path, headers=HEADERS, json=CHAT)).status_code == 503
        assert (await client.get(STATUS_PATH, headers=HEADERS)).status_code == 503
    assert not provider.calls


@pytest.mark.parametrize(
    "endpoint",
    [
        "http://inference.example.invalid/v1",
        "https://127.0.0.1/v1",
        "https://inference.example.invalid/v1?x=1",
        "https://example.invalid@inference.example.invalid/v1",
        "https://inference.example.invalid:443/v1",
        "https://other.example.invalid/v1",
    ],
)
async def test_remote_endpoint_requires_exact_approved_https(endpoint: str) -> None:
    with pytest.raises(ValueError, match="LLM_BASE_URL|LLM_REMOTE_ALLOWLIST"):
        create_app(replace(SETTINGS, llm_base_url=endpoint))


async def test_remote_environment_loading_and_fail_closed_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for key, value in {
        "APP_ENV": "staging",
        "AI_ENABLED": "1",
        "AI_PROVIDER": "remote",
        "AI_BUDGET_SECRET": BUDGET_SECRET,
        "AI_ALLOWED_ORIGINS": APP_ORIGIN,
        "SUPABASE_URL": PROJECT_URL,
        "SUPABASE_PUBLISHABLE_KEY": "fixture-publishable",
        "LLM_BASE_URL": INFERENCE_URL,
        "LLM_API_KEY": "fixture-provider",
        "LLM_REMOTE_MODEL": MODEL,
        "LLM_REMOTE_ALLOWLIST": INFERENCE_URL,
    }.items():
        monkeypatch.setenv(key, value)
    settings = Settings.from_env()
    assert settings.ai_enabled and settings.provider == "remote"
    assert settings.llm_base_url == INFERENCE_URL
    monkeypatch.setenv("APP_ENV", "production")
    assert not Settings.from_env().ai_enabled
