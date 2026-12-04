from dataclasses import dataclass, field
from os import environ
from urllib.parse import urlsplit

DEFAULT_ORIGINS = "http://localhost:8081,http://127.0.0.1:8081"
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "::1")


def loopback_url(name: str, value: str, path: str) -> str:
    try:
        url = urlsplit(value)
        host, port = url.hostname, url.port
        if host in LOOPBACK_HOSTS and port != 0:
            authority = "[::1]" if host == "::1" else host
            if port is not None:
                authority = f"{authority}:{port}"
            if value == f"http://{authority}{path}":
                return value
    except ValueError:
        pass
    raise ValueError(f"{name} must be a loopback HTTP URL with path {path or '/'}.")


def number(name: str, default: str, minimum: int, maximum: int) -> int:
    try:
        value = int(environ.get(name, default))
        if minimum <= value <= maximum:
            return value
    except ValueError:
        pass
    raise ValueError(f"{name} must be an integer from {minimum} to {maximum}.")


def temperature() -> float:
    try:
        value = float(environ.get("LLM_TEMPERATURE", "0.4"))
        if 0 <= value <= 2:
            return value
    except ValueError:
        pass
    raise ValueError("LLM_TEMPERATURE must be a number from 0 to 2.")


@dataclass(frozen=True)
class Settings:
    enabled: bool = False
    allowed_origins: tuple[str, ...] = tuple(DEFAULT_ORIGINS.split(","))
    supabase_url: str = "http://127.0.0.1:54321"
    supabase_key: str = field(default="", repr=False)
    llm_base_url: str = "http://127.0.0.1:8080/v1"
    llm_api_key: str = field(default="", repr=False)
    context_size: int = 8192
    max_output_tokens: int = 512
    temperature: float = 0.4
    max_concurrent_requests: int = 1
    request_timeout_seconds: float = 120

    @classmethod
    def from_env(cls) -> "Settings":
        enabled = environ.get("AI_ENABLED", "0")
        if enabled not in ("0", "1"):
            raise ValueError("AI_ENABLED must be 0 or 1.")
        if enabled == "0":
            return cls()

        supabase_key = environ.get("SUPABASE_PUBLISHABLE_KEY", "")
        if not supabase_key.strip():
            raise ValueError("SUPABASE_PUBLISHABLE_KEY is required when AI_ENABLED=1.")

        context_size = number("LLM_CONTEXT_SIZE", "8192", 2, 262144)
        return cls(
            enabled=True,
            allowed_origins=tuple(
                loopback_url("AI_ALLOWED_ORIGINS", origin.strip(), "")
                for origin in environ.get("AI_ALLOWED_ORIGINS", DEFAULT_ORIGINS).split(",")
            ),
            supabase_url=loopback_url(
                "SUPABASE_URL", environ.get("SUPABASE_URL", cls.supabase_url).rstrip("/"), ""
            ),
            supabase_key=supabase_key,
            llm_base_url=loopback_url(
                "LLM_BASE_URL", environ.get("LLM_BASE_URL", cls.llm_base_url).rstrip("/"), "/v1"
            ),
            llm_api_key=environ.get("LLM_API_KEY", ""),
            context_size=context_size,
            max_output_tokens=number("LLM_MAX_OUTPUT_TOKENS", "512", 1, context_size - 1),
            temperature=temperature(),
            max_concurrent_requests=number("AI_MAX_CONCURRENT_REQUESTS", "1", 1, 8),
            request_timeout_seconds=number("AI_REQUEST_TIMEOUT_SECONDS", "120", 1, 600),
        )
