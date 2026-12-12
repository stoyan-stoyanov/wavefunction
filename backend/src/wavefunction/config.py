from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from . import platforms


def _default_data_dir() -> Path:
    if os.getenv("WAVEFUNCTION_DEVELOPMENT_AUTH_BYPASS", "true").lower() == "true":
        return Path.cwd() / ".wavefunction-data"
    return platforms.data_dir()


class Settings(BaseSettings):
    # A packaged desktop can start in a project directory. Only an explicit
    # process environment may override the pairing endpoints there.
    model_config = SettingsConfigDict(
        env_prefix="WAVEFUNCTION_", env_file=None if getattr(sys, "frozen", False) else ".env", extra="ignore"
    )

    data_dir: Path = Field(default_factory=_default_data_dir)
    development_auth_bypass: bool = True
    desktop_token: str | None = None
    host: str = "127.0.0.1"
    port: int = 8765
    remote_origin: str = "https://remote.wavefunction.si"
    remote_relay: str = "wss://relay.wavefunction.si/v1"
    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://127.0.0.1:5173", "http://localhost:5173", "tauri://localhost"]
    )

    @property
    def database_path(self) -> Path:
        return self.data_dir / "wavefunction.db"

    @property
    def agent_dir(self) -> Path:
        return self.data_dir / "Agent"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    return settings
