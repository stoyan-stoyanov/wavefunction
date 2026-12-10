"""Settings › Sensor, and a chat's Sensor findings with what the user does about them."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from . import responses as api
from .schemas import SensorSettingsUpdate


def register_sensor_routes(app, get_services, authorize) -> None:
    router = APIRouter(dependencies=[Depends(authorize)])

    def sensor():
        return get_services().sensor

    def owned(thread_id: str) -> None:
        try:
            get_services().coding_workspace.thread(thread_id)
        except KeyError as error:
            raise HTTPException(404, "Chat not found") from error

    @router.get("/api/sensor/settings", response_model=api.SensorSettings)
    def sensor_settings() -> dict[str, Any]:
        return sensor().settings()

    @router.put("/api/sensor/settings", response_model=api.SensorSettings)
    def update_sensor_settings(payload: SensorSettingsUpdate) -> dict[str, Any]:
        if payload.enabled and payload.model is None:
            raise HTTPException(422, "Pick a model for Open Bot Police first.")
        if payload.enabled and not payload.categories and not payload.extra.strip():
            raise HTTPException(422, "Pick at least one thing for Open Bot Police to look for.")
        settings = payload.model_dump()
        if payload.model is not None:
            settings["model"] = payload.model.model_dump(exclude_none=True)
        return sensor().save_settings(settings)

    @router.get("/api/coding/threads/{thread_id}/sensor", response_model=api.SensorState)
    def sensor_state(thread_id: str) -> dict[str, Any]:
        owned(thread_id)
        return sensor().state(thread_id)

    @router.post(
        "/api/coding/threads/{thread_id}/sensor/{finding_id}/ignore", response_model=api.SensorFinding
    )
    def ignore_finding(thread_id: str, finding_id: str) -> dict[str, Any]:
        owned(thread_id)
        try:
            return sensor().set_status(thread_id, finding_id, "ignored")
        except KeyError as error:
            raise HTTPException(404, "Finding not found") from error

    @router.post("/api/coding/threads/{thread_id}/sensor/{finding_id}/fix", response_model=api.SensorFinding)
    async def fix_finding(thread_id: str, finding_id: str) -> dict[str, Any]:
        owned(thread_id)
        try:
            return await sensor().ask_fix(thread_id, finding_id)
        except KeyError as error:
            raise HTTPException(404, "Finding not found") from error
        except ValueError as error:
            raise HTTPException(409, str(error)) from error

    app.include_router(router)
