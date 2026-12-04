import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import ValidationError
from starlette.requests import ClientDisconnect
from starlette.responses import Response

from app.core.auth import require_session
from app.llm.schemas import MAX_BODY_BYTES, ChatRequest
from app.llm.service import TOO_LONG, ChatResponse

router = APIRouter()
protected = APIRouter(prefix="/api/v1/ai", dependencies=[Depends(require_session)])


@router.get("/health")
async def health(request: Request, response: Response) -> dict[str, str]:
    response.headers["Cache-Control"] = "no-store"
    if not request.app.state.settings.enabled:
        return {"status": "ok", "model": "disabled"}
    ready = await request.app.state.llm.ready()
    return {"status": "ok", "model": "ready" if ready else "unavailable"}


@protected.get("/status")
async def status(request: Request, response: Response) -> dict[str, bool]:
    response.headers["Cache-Control"] = "no-store"
    return {"ready": await request.app.state.llm.ready()}


@protected.post("/chat")
async def chat(request: Request) -> Response:
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != (
        "application/json"
    ):
        raise HTTPException(415, "JSON 형식으로 챗봇 메시지를 보내 주세요.")

    body = bytearray()
    try:
        async with asyncio.timeout(5):
            async for chunk in request.stream():
                if len(body) + len(chunk) > MAX_BODY_BYTES:
                    raise HTTPException(413, TOO_LONG)
                body.extend(chunk)
    except TimeoutError:
        raise HTTPException(408, "메시지 전송 시간이 초과되었습니다.") from None
    except ClientDisconnect:
        return Response(status_code=400)

    try:
        conversation = ChatRequest.model_validate_json(body)
    except ValidationError as exc:
        if any(
            error["type"] in ("string_too_long", "too_long")
            for error in (exc.errors(include_url=False, include_context=False, include_input=False))
        ):
            raise HTTPException(413, TOO_LONG) from None
        raise HTTPException(422, "대화 메시지 형식을 확인해 주세요.") from None
    return ChatResponse(request.app.state.llm, request.app.state.slots, conversation)


router.include_router(protected)
