import asyncio
from collections import Counter, deque
from math import ceil
from time import monotonic

import httpx
from fastapi import HTTPException

from app.core.auth import Session
from app.core.settings import Settings


class InferenceRateLimit:
    def __init__(self, settings: Settings, http: httpx.AsyncClient) -> None:
        self.settings = settings
        self.http = http
        self.requests: deque[tuple[float, str]] = deque()
        self.counts: Counter[str] = Counter()

    async def check(self, session: Session) -> None:
        if self.settings.provider == "remote":
            await self.reserve_shared(session)
            return
        user_id = session.user_id
        now = monotonic()
        while self.requests and self.requests[0][0] <= now - 60:
            _, expired_user = self.requests.popleft()
            self.counts[expired_user] -= 1
            if not self.counts[expired_user]:
                del self.counts[expired_user]

        if self.counts[user_id] >= self.settings.requests_per_user_minute:
            oldest = next(timestamp for timestamp, user in self.requests if user == user_id)
            self.reject(oldest + 60 - now)
        if len(self.requests) >= self.settings.requests_per_minute:
            self.reject(self.requests[0][0] + 60 - now)
        self.requests.append((now, user_id))
        self.counts[user_id] += 1

    async def reserve_shared(self, session: Session) -> None:
        settings = self.settings
        try:
            async with asyncio.timeout(3):
                response = await self.http.post(
                    f"{settings.supabase_url}/rest/v1/rpc/pilot_ai_reserve",
                    headers={
                        "Authorization": f"Bearer {session.token}",
                        "apikey": settings.supabase_key,
                        "X-Dongne-AI-Budget": settings.ai_budget_secret,
                    },
                    json={
                        "user_minute": settings.requests_per_user_minute,
                        "user_day": settings.remote_user_requests_per_day,
                        "all_minute": settings.requests_per_minute,
                        "all_day": settings.remote_requests_per_day,
                    },
                )
            response.raise_for_status()
            wait = response.json()
            if type(wait) is not int or not 0 <= wait <= 86400:
                raise ValueError
        except (TimeoutError, httpx.HTTPError, ValueError):
            raise HTTPException(
                503,
                "AI 요청 한도를 확인할 수 없습니다. 잠시 후 다시 시도하거나 직접 작성해 주세요.",
            ) from None
        if wait:
            self.reject(wait)

    @staticmethod
    def reject(wait_seconds: float) -> None:
        raise HTTPException(
            429,
            "요청이 많습니다. 잠시 후 다시 시도하거나 직접 작성해 주세요.",
            headers={"Retry-After": str(ceil(wait_seconds))},
        )
