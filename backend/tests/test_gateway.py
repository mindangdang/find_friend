import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import replace
from os import environ

import httpx
import pytest
from fastapi import FastAPI
from starlette.types import Message, Scope

from app.core.settings import Settings, loopback_url
from app.llm.client import SYSTEM_PROMPT
from app.llm.schemas import MAX_BODY_BYTES, MAX_MESSAGE_CHARS, MAX_MESSAGES
from app.main import create_app

HEADERS = {"Origin": "http://localhost:8081", "Authorization": "Bearer test-session"}
CHAT_PATH = "/api/v1/ai/chat"
STATUS_PATH = "/api/v1/ai/status"
CHAT = {"messages": [{"role": "user", "content": "안녕?"}]}
SETTINGS = Settings(enabled=True, supabase_key="test-publishable-key")

MODEL_DELTA = 'data: {"choices":[{"delta":{"content":"안녕하세요!"}}]}\r\n\r\n'.encode()
MODEL_DONE = b"data: [DONE]\n\n"
STREAM_HEADERS = {"Content-Type": "text/event-stream"}


pytestmark = pytest.mark.anyio
requires_live_model = pytest.mark.skipif(
    environ.get("DONGNE_AI_LIVE") != "1",
    reason="Set DONGNE_AI_LIVE=1 and start the local model to run this check.",
)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@asynccontextmanager
async def gateway_client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as client,
    ):
        yield client


class ModelStub:
    def __init__(self) -> None:
        self.ready = True
        self.auth_status = 200
        self.llm_api_key = ""
        self.tokens = 100
        self.native_token_count = True
        self.slot_context = 8192
        self.calls: list[str] = []
        self.template_messages: list[dict[str, str]] = []
        self.llm_request: dict = {}
        self.completion: httpx.AsyncByteStream | None = None
        self.completion_status = 200

    async def respond(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.calls.append(path)
        if path == "/auth/v1/user":
            assert request.url.host == "127.0.0.1"
            assert request.headers["apikey"] == "test-publishable-key"
            assert request.headers["Authorization"] == "Bearer test-session"
            return httpx.Response(self.auth_status, json={"id": "test-user"})
        if self.llm_api_key:
            assert request.headers["Authorization"] == f"Bearer {self.llm_api_key}"
        else:
            assert "Authorization" not in request.headers
        assert "apikey" not in request.headers
        if path == "/health":
            if self.ready:
                return httpx.Response(200, json={"status": "ok"})
            raise httpx.ConnectError("private model path in upstream failure")
        if path == "/props":
            if not self.ready:
                raise httpx.ConnectError("private model path in upstream failure")
            return httpx.Response(
                200, json={"default_generation_settings": {"n_ctx": self.slot_context}}
            )
        if path == "/v1/chat/completions/input_tokens":
            if not self.native_token_count:
                return httpx.Response(404)
            self.template_messages = json.loads(request.content)["messages"]
            return httpx.Response(200, json={"input_tokens": self.tokens})
        if path == "/apply-template":
            self.template_messages = json.loads(request.content)["messages"]
            return httpx.Response(200, json={"prompt": "formatted conversation"})
        if path == "/tokenize":
            assert json.loads(request.content) == {
                "content": "formatted conversation",
                "add_special": True,
                "parse_special": True,
            }
            return httpx.Response(200, json={"tokens": [1] * self.tokens})
        if path == "/v1/chat/completions":
            self.llm_request = json.loads(request.content)
            if self.completion is not None:
                return httpx.Response(
                    self.completion_status, stream=self.completion, headers=STREAM_HEADERS
                )
            return httpx.Response(
                self.completion_status, content=MODEL_DELTA + MODEL_DONE, headers=STREAM_HEADERS
            )
        raise AssertionError(f"Unexpected upstream path {path}")


class PausedGeneration(httpx.AsyncByteStream):
    def __init__(self) -> None:
        self.waiting = asyncio.Event()
        self.closed = asyncio.Event()

    async def __aiter__(self) -> AsyncIterator[bytes]:
        yield MODEL_DELTA[:11]
        yield MODEL_DELTA[11:]
        self.waiting.set()
        await asyncio.Future()

    async def aclose(self) -> None:
        self.closed.set()


def events(response: httpx.Response) -> list[dict]:
    return [
        json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")
    ]


class ChatConnection:
    def __init__(self, chat: dict = CHAT, *, disconnect_after_delta: bool = False) -> None:
        headers = {**HEADERS, "Content-Type": "application/json"}
        self.scope: Scope = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.4"},
            "http_version": "1.1",
            "scheme": "http",
            "path": CHAT_PATH,
            "raw_path": CHAT_PATH.encode(),
            "method": "POST",
            "query_string": b"",
            "headers": [(key.lower().encode(), value.encode()) for key, value in headers.items()],
        }
        self.disconnected = asyncio.Event()
        self.sent: list[Message] = []
        self.body = json.dumps(chat).encode()
        self.disconnect_after_delta = disconnect_after_delta

    async def receive(self) -> Message:
        if self.body:
            body, self.body = self.body, b""
            return {"type": "http.request", "body": body}
        await self.disconnected.wait()
        return {"type": "http.disconnect"}

    async def send(self, message: Message) -> None:
        self.sent.append(message)
        if self.disconnect_after_delta and b'"type": "delta"' in message.get("body", b""):
            self.disconnected.set()
            await asyncio.Future()


class LiveModelTransport(httpx.AsyncHTTPTransport):
    def __init__(self) -> None:
        super().__init__(trust_env=False)
        self.completions: list[httpx.Response] = []

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/user":
            assert request.headers["Authorization"] == "Bearer test-session"
            return httpx.Response(200, json={"id": "test-user"})
        response = await super().handle_async_request(request)
        if request.url.path == "/v1/chat/completions":
            self.completions.append(response)
        return response


def live_settings(**overrides) -> Settings:
    llm_url = loopback_url(
        "LLM_BASE_URL", environ.get("LLM_BASE_URL", SETTINGS.llm_base_url), "/v1"
    )
    return replace(
        SETTINGS, llm_base_url=llm_url, llm_api_key=environ.get("LLM_API_KEY", ""), **overrides
    )


async def test_health_checks_and_gate() -> None:
    upstream = ModelStub()
    transport = httpx.MockTransport(upstream.respond)
    async with gateway_client(create_app(Settings(), transport=transport)) as client:
        assert (await client.get("/health")).json() == {"status": "ok", "model": "disabled"}
        assert (await client.get(STATUS_PATH, headers=HEADERS)).status_code == 503
        assert (await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)).status_code == 503
    assert upstream.calls == []

    async with gateway_client(create_app(SETTINGS, transport=transport)) as client:
        assert (await client.get("/health")).json() == {"status": "ok", "model": "ready"}
        assert (await client.get(STATUS_PATH, headers=HEADERS)).json() == {"ready": True}
        upstream.ready = False
        assert (await client.get("/health")).json() == {"status": "ok", "model": "unavailable"}
        assert (await client.get(STATUS_PATH, headers=HEADERS)).json() == {"ready": False}
        failed = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert failed.status_code == 503
        assert "private model path" not in failed.text


@pytest.mark.parametrize("method,path", [("GET", STATUS_PATH), ("POST", CHAT_PATH)])
async def test_requires_exact_origin_and_verified_bearer(method: str, path: str) -> None:
    upstream = ModelStub()
    async with gateway_client(
        create_app(SETTINGS, transport=httpx.MockTransport(upstream.respond))
    ) as client:
        for origin in (None, "null", "http://localhost:8081.example.com", "http://localhost:8081/"):
            headers = {"Origin": origin} if origin is not None else {}
            rejected = await client.request(method, path, headers=headers)
            assert rejected.status_code == 403
            assert "access-control-allow-origin" not in rejected.headers
        assert (
            await client.request(method, path, headers={"Origin": HEADERS["Origin"]})
        ).status_code == 401
        assert upstream.calls == []

        upstream.auth_status = 401
        rejected = await client.request(method, path, headers=HEADERS)
        assert rejected.status_code == 401
        assert rejected.headers["www-authenticate"] == "Bearer"
        assert upstream.calls == ["/auth/v1/user"]

        upstream.auth_status = 502
        assert (await client.request(method, path, headers=HEADERS)).status_code == 503


async def test_cors_preflight() -> None:
    async with gateway_client(create_app(SETTINGS)) as client:
        headers = {
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        }
        accepted = await client.options(CHAT_PATH, headers={**headers, "Origin": HEADERS["Origin"]})
        assert accepted.status_code == 200
        assert accepted.headers["access-control-allow-origin"] == HEADERS["Origin"]
        rejected = await client.options(
            CHAT_PATH, headers={**headers, "Origin": "http://example.com"}
        )
        assert rejected.status_code == 400
        assert "access-control-allow-origin" not in rejected.headers


async def test_chat_stream_relays_deltas_and_includes_complete_context() -> None:
    upstream = ModelStub()
    messages = [
        *CHAT["messages"],
        {"role": "assistant", "content": "안녕하세요!"},
        {"role": "user", "content": "지금 무슨 이야기를 했지?"},
    ]
    settings = replace(SETTINGS, max_output_tokens=256, temperature=0.25)
    async with gateway_client(
        create_app(settings, transport=httpx.MockTransport(upstream.respond))
    ) as client:
        response = await client.post(CHAT_PATH, headers=HEADERS, json={"messages": messages})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["access-control-allow-origin"] == HEADERS["Origin"]
    assert events(response) == [
        {"type": "delta", "text": "안녕하세요!"},
        {"type": "done"},
    ]
    assert upstream.template_messages == [{"role": "system", "content": SYSTEM_PROMPT}, *messages]
    assert upstream.llm_request == {
        "messages": upstream.template_messages,
        "stream": True,
        "cache_prompt": False,
        "max_tokens": 256,
        "temperature": 0.25,
    }


@pytest.mark.parametrize(
    "invalid",
    [
        {"messages": []},
        {"messages": [{"role": "system", "content": "private message"}]},
        {"messages": [{"role": "user", "content": 123}]},
        {"messages": [{"role": "user", "content": "    "}]},
        {"messages": [{"role": "assistant", "content": "private message"}]},
        {"messages": [{"role": "user", "content": "a"}, {"role": "user", "content": "b"}]},
        {"messages": [*CHAT["messages"], {"role": "assistant", "content": "a"}]},
        {**CHAT, "max_tokens": 9999},
    ],
)
async def test_invalid_inputs_do_not_reach_model(invalid: dict) -> None:
    upstream = ModelStub()
    async with gateway_client(
        create_app(SETTINGS, transport=httpx.MockTransport(upstream.respond))
    ) as client:
        response = await client.post(CHAT_PATH, headers=HEADERS, json=invalid)
        assert response.status_code == 422
        assert "private message" not in response.text
        assert upstream.calls == ["/auth/v1/user"]


@pytest.mark.parametrize("native_token_count", [True, False])
async def test_rejects_long_request_and_model_context_overflow(native_token_count: bool) -> None:
    upstream = ModelStub()
    upstream.native_token_count = native_token_count
    async with gateway_client(
        create_app(SETTINGS, transport=httpx.MockTransport(upstream.respond))
    ) as client:
        client_headers = {**HEADERS, "Content-Type": "application/json"}
        oversized = await client.post(
            CHAT_PATH, headers=client_headers, content=b" " * (MAX_BODY_BYTES + 1)
        )
        assert oversized.status_code == 413
        invalid_json = await client.post(CHAT_PATH, headers=client_headers, content=b"{")
        assert invalid_json.status_code == 422
        wrong_type = await client.post(CHAT_PATH, headers=HEADERS, content="some data")
        assert wrong_type.status_code == 415

        too_many_chars = {"messages": [{"role": "user", "content": "a" * (MAX_MESSAGE_CHARS + 1)}]}
        assert (
            await client.post(CHAT_PATH, headers=HEADERS, json=too_many_chars)
        ).status_code == 413
        too_many_messages = {"messages": CHAT["messages"] * (MAX_MESSAGES + 1)}
        assert (
            await client.post(CHAT_PATH, headers=HEADERS, json=too_many_messages)
        ).status_code == 413

        upstream.slot_context = 1024
        upstream.tokens = 513  # 513 input + 512 output does not fit.
        assert (await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)).status_code == 413
        assert "/v1/chat/completions" not in upstream.calls
        upstream.tokens -= 1
        assert (await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)).status_code == 200


async def test_stream_timeout_closes_upstream_and_releases_capacity() -> None:
    upstream = ModelStub()
    generation = PausedGeneration()
    upstream.completion = generation
    app = create_app(
        replace(SETTINGS, request_timeout_seconds=0.05),
        transport=httpx.MockTransport(upstream.respond),
    )
    async with gateway_client(app) as client:
        response = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert response.status_code == 200
        assert [event["type"] for event in events(response)] == ["delta", "error"]
        assert "시간" in events(response)[-1]["message"]
        assert generation.closed.is_set()
        upstream.completion = None
        recovered = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert events(recovered)[-1] == {"type": "done"}


async def test_disconnect_cancels_inflight_stream_and_concurrency_limit_rejects_overlap() -> None:
    upstream = ModelStub()
    generation = PausedGeneration()
    upstream.completion = generation
    app = create_app(SETTINGS, transport=httpx.MockTransport(upstream.respond))
    connection = ChatConnection()

    async with gateway_client(app) as client:
        active = asyncio.create_task(app(connection.scope, connection.receive, connection.send))
        try:
            async with asyncio.timeout(2):
                await generation.waiting.wait()
                overlapping = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
                assert overlapping.status_code == 429
                assert overlapping.headers["retry-after"] == "1"
        finally:
            connection.disconnected.set()
            await asyncio.wait_for(active, timeout=2)
        assert generation.closed.is_set()
        assert (
            b"".join(message.get("body", b"") for message in connection.sent).count(b'"type":') == 1
        )
        upstream.completion = None
        recovered = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert events(recovered)[-1] == {"type": "done"}


async def test_upstream_http_error_is_sanitized() -> None:
    upstream = ModelStub()
    upstream.completion_status = 500
    async with gateway_client(
        create_app(SETTINGS, transport=httpx.MockTransport(upstream.respond))
    ) as client:
        response = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
    assert response.status_code == 503
    assert "안녕하세요!" not in response.text
    assert "로컬 AI" in response.json()["detail"]


async def test_auth_endpoint_redirect_cannot_forward_credentials() -> None:
    calls: list[str] = []

    def redirect(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(307, headers={"Location": "https://remote.invalid/auth"})

    async with gateway_client(
        create_app(SETTINGS, transport=httpx.MockTransport(redirect))
    ) as client:
        response = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
    assert response.status_code == 503
    assert calls == ["http://127.0.0.1:54321/auth/v1/user"]


async def test_llama_key_is_sent_only_to_model_routes() -> None:
    upstream = ModelStub()
    upstream.llm_api_key = "test-model-key"
    upstream.native_token_count = False
    settings = replace(SETTINGS, llm_api_key=upstream.llm_api_key)
    async with gateway_client(
        create_app(settings, transport=httpx.MockTransport(upstream.respond))
    ) as client:
        assert (await client.get("/health")).json()["model"] == "ready"
        response = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
    assert events(response)[-1] == {"type": "done"}


@pytest.mark.parametrize(
    "name, invalid",
    [
        ("SUPABASE_URL", "https://remote.invalid"),
        ("AI_ALLOWED_ORIGINS", "*"),
        ("LLM_BASE_URL", "http://127.0.0.1:8080/v1?unexpected=value"),
        ("LLM_BASE_URL", "http://localhost@remote.invalid/v1"),
        ("LLM_TEMPERATURE", "nan"),
        ("AI_MAX_CONCURRENT_REQUESTS", "0"),
        ("AI_ENABLED", "true"),
    ],
)
async def test_enabled_gateway_validates_its_configuration(
    monkeypatch: pytest.MonkeyPatch, name: str, invalid: str
) -> None:
    monkeypatch.setenv("AI_ENABLED", "1")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "test-publishable-key")
    monkeypatch.setenv(name, invalid)
    with pytest.raises(ValueError, match=name) as error:
        Settings.from_env()
    if name == "LLM_BASE_URL":
        assert invalid not in str(error.value)


@pytest.mark.live
@requires_live_model
async def test_live_stream_and_context_limit() -> None:
    upstream = LiveModelTransport()
    settings = live_settings(context_size=768, max_output_tokens=512)
    async with gateway_client(create_app(settings, transport=upstream)) as client:
        assert (await client.get("/health")).json() == {"status": "ok", "model": "ready"}
        long_chat = {"messages": [{"role": "user", "content": "가나다라 마바사 아자차카. " * 500}]}
        rejected = await client.post(CHAT_PATH, headers=HEADERS, json=long_chat)
        assert rejected.status_code == 413, rejected.text
        assert not upstream.completions

        response = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert response.status_code == 200, response.text
        assert response.headers["content-type"].startswith("text/event-stream")
        stream = events(response)
        assert stream[-1] == {"type": "done"}
        assert any(event["type"] == "delta" and event["text"].strip() for event in stream[:-1])


@pytest.mark.live
@requires_live_model
async def test_live_disconnect_closes_model_stream() -> None:
    upstream = LiveModelTransport()
    app = create_app(live_settings(), transport=upstream)
    chat = {
        "messages": [
            {
                "role": "user",
                "content": "한국의 여러 도시를 소개하는 긴 글을 한국어로 써 줘.",
            }
        ]
    }
    connection = ChatConnection(chat, disconnect_after_delta=True)
    async with gateway_client(app) as client:
        await asyncio.wait_for(
            app(connection.scope, connection.receive, connection.send),
            timeout=125,
        )
        assert connection.disconnected.is_set()
        assert len(upstream.completions) == 1 and upstream.completions[0].is_closed
        recovered = await client.post(CHAT_PATH, headers=HEADERS, json=CHAT)
        assert recovered.status_code == 200, recovered.text
        assert events(recovered)[-1] == {"type": "done"}
