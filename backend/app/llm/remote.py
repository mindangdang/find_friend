import asyncio
from dataclasses import dataclass
from typing import Any

import httpx

from app.llm.client import CompletionProvider, ModelUnavailable


@dataclass(frozen=True)
class RemoteCapabilities:
    context_size: int
    structured_output: bool


class RemoteInferenceProvider(CompletionProvider):
    """HTTPS inference contract for an approved staging adapter."""

    def generation_options(self) -> dict[str, str | bool]:
        return {"model": self.settings.remote_model}

    async def _capabilities(self) -> RemoteCapabilities:
        response = await self.http.get(
            f"{self.settings.llm_base_url}/inference/capabilities", headers=self.headers
        )
        response.raise_for_status()
        result: Any = response.json()
        if not isinstance(result, dict):
            raise ModelUnavailable
        context_size = result.get("context_size")
        structured_output = result.get("structured_output")
        if (
            result.get("model") != self.settings.remote_model
            or result.get("ready") is not True
            or result.get("streaming") is not True
            or result.get("input_token_count") is not True
            or type(structured_output) is not bool
            or type(context_size) is not int
            or not 1 < context_size <= 262144
        ):
            raise ModelUnavailable
        return RemoteCapabilities(context_size, structured_output)

    async def ready(self) -> bool:
        try:
            async with asyncio.timeout(2):
                await self._capabilities()
        except (TimeoutError, httpx.HTTPError, ValueError, ModelUnavailable):
            return False
        return True

    async def check_context(
        self, messages: list[dict[str, str]], *, schema: dict | None = None
    ) -> None:
        try:
            capabilities = await self._capabilities()
            if schema is not None and not capabilities.structured_output:
                raise ModelUnavailable
            payload: dict[str, Any] = {"model": self.settings.remote_model, "messages": messages}
            if schema is not None:
                payload["response_format"] = self.response_format(schema)
            response = await self.http.post(
                f"{self.settings.llm_base_url}/inference/input-tokens",
                headers=self.headers,
                json=payload,
            )
            response.raise_for_status()
            result = response.json()
            if not isinstance(result, dict) or result.get("model") != self.settings.remote_model:
                raise ModelUnavailable
            count = result.get("input_tokens")
            if type(count) is not int or count <= 0:
                raise ModelUnavailable
        except (httpx.HTTPStatusError, ValueError) as exc:
            raise ModelUnavailable from exc
        self.require_context(count, capabilities.context_size)

    async def structured(self, messages: list[dict[str, str]], schema: dict) -> str:
        return await self.complete(messages, self.response_format(schema))

    @staticmethod
    def response_format(schema: dict) -> dict:
        return {
            "type": "json_schema",
            "json_schema": {"name": "find_friend_result", "schema": schema},
        }
