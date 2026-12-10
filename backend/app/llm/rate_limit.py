from collections import Counter, deque
from math import ceil
from time import monotonic

from fastapi import HTTPException

from app.core.settings import Settings


class InferenceRateLimit:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.requests: deque[tuple[float, str]] = deque()
        self.counts: Counter[str] = Counter()
        self.remote_requests: deque[float] = deque()

    def check(self, user_id: str) -> None:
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
        if self.settings.provider == "remote":
            while self.remote_requests and self.remote_requests[0] <= now - 86400:
                self.remote_requests.popleft()
            if len(self.remote_requests) >= self.settings.remote_requests_per_day:
                self.reject(self.remote_requests[0] + 86400 - now)
            self.remote_requests.append(now)

        self.requests.append((now, user_id))
        self.counts[user_id] += 1

    @staticmethod
    def reject(wait_seconds: float) -> None:
        raise HTTPException(
            429,
            "요청이 많습니다. 잠시 후 다시 시도하거나 직접 작성해 주세요.",
            headers={"Retry-After": str(ceil(wait_seconds))},
        )
