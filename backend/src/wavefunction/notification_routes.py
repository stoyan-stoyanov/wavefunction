"""Settings › Notifications, and what the desktop shell shows: notifications and the menu bar's chats."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query

from . import notifications
from . import responses as api
from .schemas import NotificationSettings, SeenRuns


def register_notification_routes(app, get_services, authorize) -> None:
    router = APIRouter(prefix="/api/notifications", dependencies=[Depends(authorize)])

    @router.get("/settings", response_model=NotificationSettings)
    def get_notification_settings() -> dict[str, bool]:
        return notifications.settings(get_services().repository)

    @router.put("/settings", response_model=NotificationSettings)
    def set_notification_settings(payload: NotificationSettings) -> dict[str, bool]:
        services = get_services()
        services.repository.set_setting("notifications", payload.model_dump())
        # The menu bar icon appears or goes at once.
        services.task_news.wake()
        return notifications.settings(services.repository)

    @router.get("/pending", response_model=api.PendingNotifications)
    async def pending_notifications(
        after: str | None = None, visible: str | None = None, wait: Annotated[float, Query(ge=0, le=30)] = 0
    ) -> dict[str, Any]:
        """What the desktop shell shows next. It asks again with the cursor this returned, waiting up
        to `wait` seconds for news when there is nothing yet."""
        services = get_services()
        return await notifications.wait_pending(
            services.coding_workspace, services.task_news, after, visible, wait
        )

    @router.put("/seen", status_code=204)
    def report_seen(payload: SeenRuns) -> None:
        """Each chat's last finished task the user has seen, which the interface keeps: the menu bar
        lists the chats whose newer work they haven't."""
        news = get_services().task_news
        news.seen = payload.runs
        news.wake()

    app.include_router(router)
