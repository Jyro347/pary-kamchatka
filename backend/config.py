from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent

INSECURE_DEFAULT_SECRETS = {
    "",
    "change-me-in-production",
    "pary-local-internal-secret",
    "replace-with-unique-32-char-random-secret",
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = Field(default="Пары — Real-Time API")
    app_env: str = Field(default="development")
    host: str = Field(default="0.0.0.0")
    port: int = Field(default=8000)
    log_level: str = Field(default="INFO")

    cors_origins: str = Field(
        default="http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173"
    )
    database_url: str = Field(default=f"file:{PROJECT_ROOT / '.data' / 'pary.db'}")
    turso_database_url: str = Field(default="")
    turso_auth_token: str = Field(default="")

    internal_event_secret: str = Field(default="pary-local-internal-secret")
    realtime_token_secret: str = Field(default="")

    @property
    def cors_origins_list(self) -> list[str]:
        return [
            origin.strip().rstrip("/")
            for origin in self.cors_origins.split(",")
            if origin.strip() and origin.strip() != "*"
        ]

    @property
    def effective_database_url(self) -> str:
        return (self.turso_database_url or self.database_url).strip()

    @property
    def is_turso(self) -> bool:
        url = self.effective_database_url.lower()
        return url.startswith(("libsql://", "https://", "http://", "wss://"))

    @property
    def turso_http_url(self) -> str:
        url = self.effective_database_url.rstrip("/")
        if url.startswith("libsql://"):
            return "https://" + url[len("libsql://"):]
        if url.startswith("wss://"):
            return "https://" + url[len("wss://"):]
        return url

    @property
    def sqlite_path(self) -> str:
        raw = self.effective_database_url
        if raw.startswith("file:"):
            path_part = raw[5:]
            if path_part == ":memory:":
                return ":memory:"
            candidate = Path(path_part)
            if not candidate.is_absolute():
                candidate = (BASE_DIR / candidate).resolve()
            return str(candidate)
        return raw

    @property
    def signing_secret(self) -> str:
        return self.realtime_token_secret or self.internal_event_secret

    def validate_production_security(self) -> None:
        if self.app_env != "production":
            return
        if self.internal_event_secret in INSECURE_DEFAULT_SECRETS or len(self.internal_event_secret) < 24:
            raise RuntimeError(
                "Production требует уникальный криптостойкий INTERNAL_EVENT_SECRET (минимум 24 символа)."
            )
        if self.signing_secret in INSECURE_DEFAULT_SECRETS or len(self.signing_secret) < 24:
            raise RuntimeError(
                "Production требует уникальный криптостойкий REALTIME_TOKEN_SECRET / INTERNAL_EVENT_SECRET."
            )
        if not self.is_turso or not self.turso_auth_token or not self.turso_http_url.startswith("https://"):
            raise RuntimeError(
                "Для удалённой базы Turso в production требуется TURSO_AUTH_TOKEN."
            )


settings = Settings()
