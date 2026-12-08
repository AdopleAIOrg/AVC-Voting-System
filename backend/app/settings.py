"""Application settings loaded from the backend .env file and environment."""

from pathlib import Path
import re

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_DIR = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    """Runtime configuration for the FastAPI application."""

    db_path: str = Field(validation_alias="DB_PATH")
    default_admin_username: str = Field(
        validation_alias="DEFAULT_ADMIN_USERNAME",
        min_length=3,
        max_length=64,
    )
    default_admin_full_name: str = Field(
        validation_alias="DEFAULT_ADMIN_FULL_NAME",
        min_length=1,
        max_length=120,
    )
    default_admin_password: SecretStr = Field(
        validation_alias="DEFAULT_ADMIN_PASSWORD",
        min_length=12,
        max_length=128,
    )
    access_token_secret: SecretStr = Field(
        default=SecretStr(""),
        validation_alias="ACCESS_TOKEN_SECRET",
    )
    device_token_secret: SecretStr = Field(
        default=SecretStr(""),
        validation_alias="DEVICE_TOKEN_SECRET",
    )
    redis_url: str | None = Field(
        default=None,
        validation_alias="REDIS_URL",
    )
    auth_cookie_secure: bool = Field(
        default=False,
        validation_alias="AUTH_COOKIE_SECURE",
    )
    role_auth_enabled: bool = Field(
        default=True,
        validation_alias="ROLE_AUTH_ENABLED",
    )

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("db_path", mode="before")
    @classmethod
    def normalize_db_path(cls, value: str) -> str:
        """Accept a SQLAlchemy URL, including a nested DATABASE_URL assignment."""
        if not isinstance(value, str):
            raise ValueError("DB_PATH must be a database URL")

        url = value.strip().strip('"').strip("'")
        if url.startswith("DATABASE_URL="):
            url = url.removeprefix("DATABASE_URL=").strip()

        if url.startswith("postgresql+psycopg2://"):
            url = url.replace(
                "postgresql+psycopg2://", "postgresql+asyncpg://", 1
            )
        elif url.startswith("postgresql://"):
            url = url.replace("postgresql://", "postgresql+asyncpg://", 1)

        if not url.startswith("postgresql+asyncpg://"):
            raise ValueError(
                "DB_PATH must use PostgreSQL with the asyncpg SQLAlchemy driver"
            )
        return url

    @field_validator("default_admin_username")
    @classmethod
    def normalize_default_admin_username(cls, value: str) -> str:
        username = value.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,63}", username):
            raise ValueError(
                "DEFAULT_ADMIN_USERNAME must use letters, numbers, dots, underscores, or hyphens"
            )
        return username

    @field_validator("default_admin_full_name")
    @classmethod
    def normalize_default_admin_full_name(cls, value: str) -> str:
        full_name = value.strip()
        if not full_name:
            raise ValueError("DEFAULT_ADMIN_FULL_NAME cannot be empty")
        return full_name


settings = Settings()
