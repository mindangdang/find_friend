import asyncio
from collections.abc import Coroutine
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ValidationError
from starlette.requests import ClientDisconnect
from starlette.responses import Response

from app.core.auth import Session, require_session
from app.intents.program_copy import (
    ProgramCopyDraft,
    ProgramCopyRequest,
    require_draft_permission,
    suggest_program_copy,
)
from app.intents.recall import RecallDraft, RecallRequest, interpret_recall
from app.intents.schemas import MAX_INTENT_BODY_BYTES, InterpretRequest, InterpretResponse
from app.intents.service import interpret
from app.llm.schemas import MAX_BODY_BYTES, ChatRequest
from app.llm.service import BUSY, TOO_LONG, ChatResponse, wait_for_disconnect

router = APIRouter()
protected = APIRouter(prefix="/api/v1/ai", dependencies=[Depends(require_session)])


@router.get("/health")
async def health(request: Request, response: Response) -> dict[str, str]:
    response.headers["Cache-Control"] = "no-store"
    if not request.app.state.settings.ai_enabled:
        return {"status": "ok", "model": "disabled"}
    if request.app.state.settings.provider == "remote":
        return {"status": "ok", "model": "configured"}
    ready = await request.app.state.llm.ready()
    return {"status": "ok", "model": "ready" if ready else "unavailable"}


@protected.get("/status")
async def status(request: Request, response: Response) -> dict[str, bool]:
    response.headers["Cache-Control"] = "no-store"
    return {"ready": await request.app.state.llm.ready()}


async def read_json(request: Request, limit: int, too_long: str, format_error: str) -> bytearray:
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != (
        "application/json"
    ):
        raise HTTPException(415, format_error)

    body = bytearray()
    try:
        async with asyncio.timeout(5):
            async for chunk in request.stream():
                if len(body) + len(chunk) > limit:
                    raise HTTPException(413, too_long)
                body.extend(chunk)
    except TimeoutError:
        raise HTTPException(408, "메시지 전송 시간이 초과되었습니다.") from None
    return body


async def read_model[T: BaseModel](
    model: type[T], request: Request, limit: int, too_long: str, format_error: str
) -> T:
    return model.model_validate_json(await read_json(request, limit, too_long, format_error))


async def until_disconnect[T](request: Request, operation: Coroutine[Any, Any, T]) -> T | Response:
    work = asyncio.create_task(operation)
    disconnected = asyncio.create_task(wait_for_disconnect(request.receive))
    try:
        done, _ = await asyncio.wait((work, disconnected), return_when=asyncio.FIRST_COMPLETED)
        if disconnected in done:
            return Response(status_code=499)
        return work.result()
    finally:
        for task in (work, disconnected):
            task.cancel()
        await asyncio.gather(work, disconnected, return_exceptions=True)


@protected.post("/chat")
async def chat(request: Request, session: Annotated[Session, Depends(require_session)]) -> Response:
    try:
        conversation = await read_model(
            ChatRequest,
            request,
            MAX_BODY_BYTES,
            TOO_LONG,
            "JSON 형식으로 챗봇 메시지를 보내 주세요.",
        )
    except ClientDisconnect:
        return Response(status_code=400)
    except ValidationError as exc:
        if any(
            error["type"] in ("string_too_long", "too_long")
            for error in (exc.errors(include_url=False, include_context=False, include_input=False))
        ):
            raise HTTPException(413, TOO_LONG) from None
        raise HTTPException(422, "대화 메시지 형식을 확인해 주세요.") from None
    state = request.app.state
    if state.slots.locked():
        raise HTTPException(429, BUSY, headers={"Retry-After": "1"})
    state.inference_rate_limit.check(session.user_id)
    return ChatResponse(state.llm, state.slots, conversation)


@protected.post("/intents/interpret", response_model=InterpretResponse)
async def interpret_intent(
    request: Request, response: Response, session: Annotated[Session, Depends(require_session)]
) -> InterpretResponse | Response:
    too_long = "문장이 너무 깁니다. 500자 이내로 입력해 주세요."
    try:
        payload = await read_model(
            InterpretRequest,
            request,
            MAX_INTENT_BODY_BYTES,
            too_long,
            "JSON 형식으로 만남 문장을 보내 주세요.",
        )
    except ClientDisconnect:
        return Response(status_code=400)
    except ValidationError as exc:
        if any(
            error["type"] == "string_too_long" and error["loc"] == ("text",)
            for error in exc.errors(include_url=False, include_context=False, include_input=False)
        ):
            raise HTTPException(413, too_long) from None
        raise HTTPException(422, "만남 문장과 시간대의 형식을 확인해 주세요.") from None

    state = request.app.state
    response.headers["Cache-Control"] = "no-store"
    return await until_disconnect(
        request,
        interpret(payload, state.llm, state.slots, state.inference_rate_limit, state.http, session),
    )


@protected.post(
    "/participants/interpret", response_model=RecallDraft, response_model_exclude_none=True
)
async def interpret_participant(
    request: Request, response: Response, session: Annotated[Session, Depends(require_session)]
) -> RecallDraft | Response:
    try:
        payload = await read_model(
            RecallRequest,
            request,
            1600,
            "검색 문장은 160자까지 입력해 주세요.",
            "검색 문장을 확인해 주세요.",
        )
    except ClientDisconnect:
        return Response(status_code=400)
    except ValidationError:
        raise HTTPException(422, "검색 문장을 확인해 주세요.") from None
    state = request.app.state
    state.inference_rate_limit.check(session.user_id)
    response.headers["Cache-Control"] = "no-store"
    return await until_disconnect(request, interpret_recall(payload, state.llm, state.slots))


@protected.post("/programs/draft", response_model=ProgramCopyDraft)
async def draft_program_copy(
    request: Request, response: Response, session: Annotated[Session, Depends(require_session)]
) -> ProgramCopyDraft | Response:
    try:
        payload = await read_model(
            ProgramCopyRequest,
            request,
            8000,
            "운영 사실을 줄마다 240자 이내로 입력해 주세요.",
            "운영 사실을 확인해 주세요.",
        )
    except ClientDisconnect:
        return Response(status_code=400)
    except ValidationError:
        raise HTTPException(422, "운영 사실을 2줄 이상 8줄 이하로 입력해 주세요.") from None
    state = request.app.state
    state.inference_rate_limit.check(session.user_id)
    await require_draft_permission(state.http, state.settings, session)
    response.headers["Cache-Control"] = "no-store"
    return await until_disconnect(request, suggest_program_copy(payload, state.llm, state.slots))


router.include_router(protected)
