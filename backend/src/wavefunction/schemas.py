from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from .spec_common import ModelSpec


class ApprovalDecision(BaseModel):
    decision: Literal["approve", "reject"]
    feedback: str = Field(default="", max_length=4000)
    expected_approval: int | None = Field(default=None, ge=1)


class ConnectionUpdate(BaseModel):
    model: ModelSpec


class EnabledModelsUpdate(BaseModel):
    models: list[str] = Field(default_factory=list)


class ZeroDataRetentionUpdate(BaseModel):
    enabled: bool


class NotificationSettings(BaseModel):
    desktop: bool
    input: bool
    sound: bool
    previews: bool
    # The menu bar icon listing running and unchecked chats.
    tray: bool = True


class SeenRuns(BaseModel):
    """Each chat's last finished task the user has seen, by chat id."""

    runs: dict[str, str | None]


class SecretUpdate(BaseModel):
    value: str = Field(min_length=1, max_length=10000)


class GrantCreate(BaseModel):
    """One outside folder the user makes available to coding tasks.

    Grants never come from a spec. A model may say an agent uses a write tool; it may never
    decide which paths that reaches.
    """

    path: str = Field(min_length=1, max_length=4096)
    writable: bool = False


class SensorSettingsUpdate(BaseModel):
    enabled: bool = False
    model: ModelSpec | None = None
    categories: list[
        Literal["bug", "security", "weakened_check", "unsupported_claim", "out_of_scope", "misalignment"]
    ] = Field(
        default_factory=lambda: [
            "security",
            "weakened_check",
            "unsupported_claim",
            "out_of_scope",
            "misalignment",
        ]
    )
    extra: str = Field(default="", max_length=2000)
    reasoning: bool = True
    timing: Literal["working", "turn_end"] = "working"
    min_severity: Literal["high", "medium", "low"] = "medium"
    steer: bool = False
