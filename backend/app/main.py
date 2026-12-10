import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from starlette.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.core.settings import Settings
from app.llm.client import LocalLlamaProvider
from app.llm.rate_limit import InferenceRateLimit
from app.llm.remote import RemoteInferenceProvider


def create_app(
    settings: Settings | None = None, *, transport: httpx.AsyncBaseTransport | None = None
) -> FastAPI:
    settings = settings or Settings.from_env()
    settings.validate_provider()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with httpx.AsyncClient(
            transport=transport,
            trust_env=False,
            follow_redirects=False,
            timeout=httpx.Timeout(15.0, read=None, connect=2.0),
        ) as client:
            app.state.http = client
            app.state.llm = None
            if settings.ai_enabled:
                provider = (
                    RemoteInferenceProvider if settings.provider == "remote" else LocalLlamaProvider
                )
                app.state.llm = provider(client, settings)
            app.state.slots = asyncio.Semaphore(settings.max_concurrent_requests)
            app.state.inference_rate_limit = InferenceRateLimit(settings, client)
            yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_methods=("GET", "POST"),
        allow_headers=("Authorization", "Content-Type"),
    )
    app.include_router(router)
    return app


app = create_app()
