import asyncio
import re
from dataclasses import dataclass, field

import httpx
from fastapi import HTTPException, Request

from app.core.settings import Settings

UNAUTHORIZED = "로그인이 필요합니다. 다시 로그인해 주세요."
AUTH_UNAVAILABLE = "로그인 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요."
BEARER_TOKEN = re.compile(r"[a-zA-Z0-9._~+/-]+=*")


@dataclass(frozen=True)
class Session:
    user_id: str
    token: str = field(repr=False)


async def require_session(request: Request) -> Session:
    settings: Settings = request.app.state.settings
    if not settings.enabled:
        raise HTTPException(503, "로컬 AI 채팅이 꺼져 있습니다.")
    origins = request.headers.getlist("origin")
    if len(origins) != 1 or origins[0] not in settings.allowed_origins:
        raise HTTPException(403, "허용된 개발 웹 앱에서 다시 시도해 주세요.")

    authorization = request.headers.getlist("authorization")
    if len(authorization) == 1:
        scheme, _, token = authorization[0].partition(" ")
        if scheme.lower() == "bearer" and BEARER_TOKEN.fullmatch(token):
            return await verify_token(request.app.state.http, settings, token)
    raise HTTPException(401, UNAUTHORIZED, headers={"WWW-Authenticate": "Bearer"})


async def verify_token(http: httpx.AsyncClient, settings: Settings, token: str) -> Session:
    try:
        async with asyncio.timeout(3):
            response = await http.get(
                f"{settings.supabase_url}/auth/v1/user",
                headers={"Authorization": f"Bearer {token}", "apikey": settings.supabase_key},
            )
        if response.status_code == 200:
            user = response.json()
            if isinstance(user, dict) and isinstance(user.get("id"), str) and user["id"]:
                return Session(user["id"], token)
            raise ValueError("Invalid user response")
    except (TimeoutError, httpx.RequestError, ValueError):
        raise HTTPException(503, AUTH_UNAVAILABLE) from None
    if response.status_code in (400, 401, 403):
        raise HTTPException(401, UNAUTHORIZED, headers={"WWW-Authenticate": "Bearer"})
    raise HTTPException(503, AUTH_UNAVAILABLE)
