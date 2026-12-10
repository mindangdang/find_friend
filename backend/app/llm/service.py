import asyncio
import json

import httpx
from starlette.responses import JSONResponse, Response
from starlette.types import Receive, Scope, Send

from app.llm.client import SYSTEM_PROMPT, ContextTooLong, InferenceProvider, ModelUnavailable
from app.llm.schemas import ChatRequest

BUSY = "다른 응답을 생성 중입니다. 잠시 후 다시 시도해 주세요."
TOO_LONG = "대화가 너무 깁니다. 짧은 메시지나 새 대화로 다시 시도해 주세요."
TIMEOUT = "AI 응답 시간이 초과되었습니다. 다시 시도해 주세요."
UNAVAILABLE = "로컬 AI에 연결할 수 없습니다. 모델 서버를 확인한 뒤 다시 시도해 주세요."


def sse(event: dict[str, str]) -> bytes:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n".encode()


async def wait_for_disconnect(receive: Receive) -> None:
    while (await receive())["type"] != "http.disconnect":
        pass


class ChatResponse(Response):
    def __init__(
        self, llm: InferenceProvider, slots: asyncio.Semaphore, conversation: ChatRequest
    ) -> None:
        super().__init__(
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )
        del self.headers["content-length"]
        self.llm = llm
        self.slots = slots
        self.messages = [
            {"role": "system", "content": SYSTEM_PROMPT},
            *(message.model_dump() for message in conversation.messages),
        ]

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        # Listen before preflight so an abandoned request cannot start generation later.
        pending = asyncio.create_task(wait_for_disconnect(receive))
        work = asyncio.create_task(self.respond(scope, receive, send))
        try:
            done, _ = await asyncio.wait((pending, work), return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except OSError:
            # ASGI servers can report a closed connection through send as well as receive.
            pass
        finally:
            pending.cancel()
            work.cancel()
            await asyncio.gather(pending, work, return_exceptions=True)

    async def respond(self, scope: Scope, receive: Receive, send: Send) -> None:
        if self.slots.locked():
            await JSONResponse({"detail": BUSY}, status_code=429, headers={"Retry-After": "1"})(
                scope, receive, send
            )
            return

        started = False
        try:
            async with self.slots, asyncio.timeout(self.llm.settings.request_timeout_seconds):
                await self.llm.check_context(self.messages)
                async with self.llm.stream(self.messages) as deltas:
                    await send(
                        {
                            "type": "http.response.start",
                            "status": 200,
                            "headers": self.raw_headers,
                        }
                    )
                    started = True
                    async for delta in deltas:
                        await send(
                            {
                                "type": "http.response.body",
                                "body": sse({"type": "delta", "text": delta}),
                                "more_body": True,
                            }
                        )
        except ContextTooLong:
            status, error = 413, TOO_LONG
        except (TimeoutError, httpx.TimeoutException):
            status, error = 504, TIMEOUT
        except (ModelUnavailable, httpx.RequestError):
            status, error = (
                503,
                "AI에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요."
                if self.llm.settings.provider == "remote"
                else UNAVAILABLE,
            )
        else:
            await send({"type": "http.response.body", "body": sse({"type": "done"})})
            return

        if started:
            await send(
                {
                    "type": "http.response.body",
                    "body": sse({"type": "error", "message": error}),
                }
            )
        else:
            await JSONResponse({"detail": error}, status_code=status)(scope, receive, send)
