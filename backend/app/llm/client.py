import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from typing import Protocol

import httpx

from app.core.settings import Settings

SYSTEM_PROMPT = (
    "당신은 동네친구 앱의 대화 도우미입니다. 기본적으로 한국어로 자연스럽고 간결하게 답하세요. "
    "사용자가 다른 언어를 요청하면 그 언어로 답하세요. "
    "모르는 정보는 모른다고 말하고, 앱에서 실제로 작업을 수행했다는 주장을 하지 마세요."
)


class ModelUnavailable(Exception):
    pass


class ContextTooLong(Exception):
    pass


class InferenceProvider(Protocol):
    settings: Settings

    async def ready(self) -> bool: ...

    async def check_context(
        self, messages: list[dict[str, str]], *, schema: dict | None = None
    ) -> None: ...

    async def structured(self, messages: list[dict[str, str]], schema: dict) -> str: ...

    def stream(
        self, messages: list[dict[str, str]]
    ) -> AbstractAsyncContextManager[AsyncIterator[str]]: ...


class CompletionProvider:
    def __init__(self, http: httpx.AsyncClient, settings: Settings) -> None:
        self.http = http
        self.settings = settings
        self.headers = (
            {"Authorization": f"Bearer {settings.llm_api_key}"} if settings.llm_api_key else {}
        )

    def generation_options(self) -> dict[str, str | bool]:
        raise NotImplementedError

    async def complete(self, messages: list[dict[str, str]], response_format: dict) -> str:
        result = await self.http.post(
            f"{self.settings.llm_base_url}/chat/completions",
            headers=self.headers,
            json={
                "messages": messages,
                "stream": False,
                **self.generation_options(),
                "max_tokens": self.settings.max_output_tokens,
                "temperature": 0,
                "response_format": response_format,
            },
        )
        try:
            result.raise_for_status()
            choice = result.json()["choices"][0]
            content = choice["message"]["content"]
            if choice["finish_reason"] != "stop" or not isinstance(content, str):
                raise ModelUnavailable
            return content
        except (httpx.HTTPStatusError, IndexError, KeyError, TypeError, ValueError) as exc:
            raise ModelUnavailable from exc

    @asynccontextmanager
    async def stream(self, messages: list[dict[str, str]]) -> AsyncIterator[AsyncIterator[str]]:
        async with self.http.stream(
            "POST",
            f"{self.settings.llm_base_url}/chat/completions",
            headers=self.headers,
            json={
                "messages": messages,
                "stream": True,
                **self.generation_options(),
                "max_tokens": self.settings.max_output_tokens,
                "temperature": self.settings.temperature,
            },
        ) as response:
            if response.status_code != 200 or not response.headers.get(
                "content-type", ""
            ).startswith("text/event-stream"):
                raise ModelUnavailable
            yield self._deltas(response)

    async def _deltas(self, response: httpx.Response) -> AsyncIterator[str]:
        data: list[str] = []
        async for line in response.aiter_lines():
            if line.startswith("data:"):
                data.append(line.removeprefix("data:").removeprefix(" "))
            elif not line and data:
                payload = "\n".join(data)
                data.clear()
                if payload == "[DONE]":
                    return
                try:
                    event = json.loads(payload)
                    if not isinstance(event, dict) or "error" in event:
                        raise ModelUnavailable
                    content = event["choices"][0]["delta"].get("content")
                except (AttributeError, IndexError, KeyError, TypeError, ValueError) as exc:
                    raise ModelUnavailable from exc
                if isinstance(content, str) and content:
                    yield content
        raise ModelUnavailable

    def require_context(self, input_tokens: int, model_context: int) -> None:
        if input_tokens + self.settings.max_output_tokens > min(
            self.settings.context_size, model_context
        ):
            raise ContextTooLong


class LocalLlamaProvider(CompletionProvider):
    def __init__(self, http: httpx.AsyncClient, settings: Settings) -> None:
        super().__init__(http, settings)
        self.native_url = settings.llm_base_url.removesuffix("/v1")

    def generation_options(self) -> dict[str, str | bool]:
        return {"cache_prompt": False}

    async def ready(self) -> bool:
        try:
            async with asyncio.timeout(2):
                result = await self.http.get(f"{self.native_url}/health", headers=self.headers)
            payload = result.json()
            return (
                result.status_code == 200
                and isinstance(payload, dict)
                and (payload.get("status") == "ok")
            )
        except (TimeoutError, httpx.RequestError, ValueError):
            return False

    async def check_context(
        self, messages: list[dict[str, str]], *, schema: dict | None = None
    ) -> None:
        try:
            props = await self.http.get(f"{self.native_url}/props", headers=self.headers)
            props.raise_for_status()
            slot_context = props.json()["default_generation_settings"]["n_ctx"]
            if type(slot_context) is not int or slot_context <= 0:
                raise ModelUnavailable
            input_tokens = await self._count_input_tokens(messages)
        except (httpx.HTTPStatusError, KeyError, TypeError, ValueError) as exc:
            raise ModelUnavailable from exc
        self.require_context(input_tokens, slot_context)

    async def _count_input_tokens(self, messages: list[dict[str, str]]) -> int:
        result = await self.http.post(
            f"{self.settings.llm_base_url}/chat/completions/input_tokens",
            headers=self.headers,
            json={"messages": messages},
        )
        if result.status_code != 404:
            result.raise_for_status()
            count = result.json()["input_tokens"]
            if type(count) is not int or count <= 0:
                raise ModelUnavailable
            return count

        # Older llama.cpp builds expose template rendering and tokenization separately.
        rendered = await self.http.post(
            f"{self.native_url}/apply-template",
            headers=self.headers,
            json={"messages": messages},
        )
        rendered.raise_for_status()
        prompt = rendered.json()["prompt"]
        if not isinstance(prompt, str) or not prompt:
            raise ModelUnavailable
        tokenized = await self.http.post(
            f"{self.native_url}/tokenize",
            headers=self.headers,
            json={"content": prompt, "add_special": True, "parse_special": True},
        )
        tokenized.raise_for_status()
        tokens = tokenized.json()["tokens"]
        if not isinstance(tokens, list) or not tokens:
            raise ModelUnavailable
        return len(tokens)

    async def structured(self, messages: list[dict[str, str]], schema: dict) -> str:
        return await self.complete(messages, {"type": "json_object", "schema": schema})
