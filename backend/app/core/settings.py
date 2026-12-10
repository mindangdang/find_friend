from dataclasses import dataclass, field
from os import environ
from re import fullmatch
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


def https_url(name: str, value: str, path: str = "") -> str:
    try:
        url = urlsplit(value)
        host = url.hostname or ""
        if (
            fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host)
            and not host.endswith((".localhost", ".local", ".internal"))
            and url.port is None
            and value == f"https://{host}{path}"
        ):
            return value
    except ValueError:
        pass
    raise ValueError(f"{name} must be an exact HTTPS domain with path {path or '/'}.")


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
    environment: str = "local"
    provider: str = "local"
    remote_allowlist: tuple[str, ...] = ()
    remote_model: str = ""
    requests_per_user_minute: int = 8
    requests_per_minute: int = 32
    remote_requests_per_day: int = 100
    remote_user_requests_per_day: int = 20
    ai_budget_secret: str = field(default="", repr=False)

    @property
    def ai_enabled(self) -> bool:
        return self.enabled and self.environment != "production"

    def validate_provider(self) -> None:
        if not self.ai_enabled:
            return
        if self.provider == "local":
            if self.environment != "local":
                raise ValueError("AI_PROVIDER=local requires APP_ENV=local.")
            loopback_url("LLM_BASE_URL", self.llm_base_url, "/v1")
            return
        if self.environment != "staging" or self.provider != "remote":
            raise ValueError("AI_PROVIDER=remote requires APP_ENV=staging.")
        if not fullmatch(r"[a-zA-Z0-9_-]{32,128}", self.ai_budget_secret):
            raise ValueError("AI_BUDGET_SECRET is required for the shared staging budget.")
        if (
            https_url("LLM_BASE_URL", self.llm_base_url, "/v1") not in self.remote_allowlist
            or not fullmatch(r"[!-~]+", self.llm_api_key)
            or not fullmatch(r"[a-zA-Z0-9._:/-]{1,96}", self.remote_model)
        ):
            raise ValueError(
                "Remote inference requires LLM_REMOTE_ALLOWLIST, LLM_API_KEY and LLM_REMOTE_MODEL."
            )

    @classmethod
    def from_env(cls) -> "Settings":
        environment = environ.get("APP_ENV", "local")
        if environment not in ("local", "staging", "production"):
            raise ValueError("APP_ENV must be local, staging or production.")
        enabled = environ.get("AI_ENABLED", "0")
        if enabled not in ("0", "1"):
            raise ValueError("AI_ENABLED must be 0 or 1.")
        if enabled == "0" or environment == "production":
            return cls(environment=environment)

        supabase_key = environ.get("SUPABASE_PUBLISHABLE_KEY", "")
        if not supabase_key.strip():
            raise ValueError("SUPABASE_PUBLISHABLE_KEY is required when AI_ENABLED=1.")

        context_size = number("LLM_CONTEXT_SIZE", "8192", 2, 262144)
        provider = environ.get("AI_PROVIDER", "local")
        if (provider, environment) not in (("local", "local"), ("remote", "staging")):
            raise ValueError("AI_PROVIDER must be local for local or remote for staging.")
        remote = provider == "remote"
        validate_url = https_url if remote else loopback_url
        settings = cls(
            enabled=True,
            environment=environment,
            provider=provider,
            allowed_origins=tuple(
                validate_url("AI_ALLOWED_ORIGINS", origin.strip(), "")
                for origin in environ.get(
                    "AI_ALLOWED_ORIGINS", "" if remote else DEFAULT_ORIGINS
                ).split(",")
            ),
            supabase_url=validate_url(
                "SUPABASE_URL", environ.get("SUPABASE_URL", cls.supabase_url).rstrip("/"), ""
            ),
            supabase_key=supabase_key,
            llm_base_url=validate_url(
                "LLM_BASE_URL", environ.get("LLM_BASE_URL", cls.llm_base_url).rstrip("/"), "/v1"
            ),
            llm_api_key=environ.get("LLM_API_KEY", "").strip(),
            context_size=context_size,
            max_output_tokens=number("LLM_MAX_OUTPUT_TOKENS", "512", 1, context_size - 1),
            temperature=temperature(),
            max_concurrent_requests=number("AI_MAX_CONCURRENT_REQUESTS", "1", 1, 8),
            request_timeout_seconds=number("AI_REQUEST_TIMEOUT_SECONDS", "120", 1, 600),
            remote_allowlist=tuple(
                https_url("LLM_REMOTE_ALLOWLIST", endpoint.strip(), "/v1")
                for endpoint in environ.get("LLM_REMOTE_ALLOWLIST", "").split(",")
            )
            if remote
            else (),
            remote_model=environ.get("LLM_REMOTE_MODEL", ""),
            requests_per_user_minute=number("AI_REQUESTS_PER_USER_MINUTE", "8", 1, 120),
            requests_per_minute=number("AI_REQUESTS_PER_MINUTE", "32", 1, 1200),
            remote_requests_per_day=number("AI_REMOTE_REQUESTS_PER_DAY", "100", 1, 10000),
            remote_user_requests_per_day=number("AI_REMOTE_USER_REQUESTS_PER_DAY", "20", 1, 1000),
            ai_budget_secret=environ.get("AI_BUDGET_SECRET", "") if remote else "",
        )
        settings.validate_provider()
        return settings
