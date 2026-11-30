import time
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status

from backend.core.logging_config import logger
from backend.core.security import require_admin, verify_internal_secret
from backend.core.websocket_manager import manager
from backend.models.schemas import (
    AdminSchedule,
    AdminScheduleSaveRequest,
    AdminWeeksResponse,
    AuthUser,
    InternalPublishEventRequest,
)
from backend.services.schedule_service import (
    UTC_PLUS_12,
    get_admin_schedule,
    list_admin_weeks,
    save_admin_schedule,
)

router = APIRouter(prefix="/api/v1", tags=["admin"])


def _default_week() -> str:
    now = datetime.now(tz=UTC_PLUS_12)
    monday = now - timedelta(days=now.weekday())
    return monday.strftime("%Y-%m-%d")


@router.get(
    "/admin/weeks",
    response_model=AdminWeeksResponse,
    summary="Статус публикации расписания по всем группам за неделю",
)
async def admin_weeks(
    week: str = Query(default_factory=_default_week),
    _: AuthUser = Depends(require_admin),
) -> AdminWeeksResponse:
    return list_admin_weeks(week)


@router.get(
    "/admin/schedule",
    response_model=AdminSchedule,
    summary="Получить расписание группы для редактирования администратором",
)
async def admin_get_schedule(
    groupId: str = Query(min_length=1),
    weekStart: str = Query(default_factory=_default_week),
    _: AuthUser = Depends(require_admin),
) -> AdminSchedule:
    return get_admin_schedule(groupId, weekStart)


@router.patch(
    "/admin/schedule",
    response_model=AdminSchedule,
    summary="Сохранить изменения расписания и разослать real-time уведомления",
)
async def admin_save_schedule(
    payload: AdminScheduleSaveRequest,
    admin: AuthUser = Depends(require_admin),
) -> AdminSchedule:
    updated, events = save_admin_schedule(admin.id, payload)
    for event in events:
        delivered = await manager.send_to_group(payload.groupId, event)
        logger.info(
            "ws_targeted_group_event type=%s group=%s delivered=%d",
            event["type"],
            payload.groupId,
            delivered,
        )
    if events:
        await manager.broadcast(
            {
                "type": "schedule.broadcast_notice",
                "entity_id": f"{payload.groupId}:{payload.weekStart}",
                "group_id": payload.groupId,
                "version": updated.version,
                "timestamp": int(time.time() * 1000),
                "payload": {
                    "groupName": updated.group.name,
                    "weekStart": payload.weekStart,
                },
            }
        )
    return updated


@router.post(
    "/internal/events",
    include_in_schema=False,
)
async def internal_publish_events(
    payload: InternalPublishEventRequest,
    x_internal_secret: str | None = Header(default=None),
) -> dict[str, int]:
    if not verify_internal_secret(x_internal_secret):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"error": "Forbidden", "code": "FORBIDDEN"},
        )
    now_ms = int(time.time() * 1000)
    delivered = 0
    for gid in set(payload.group_ids):
        delivered += await manager.send_to_group(
            gid,
            {
                "type": payload.event_type,
                "entity_id": f"{gid}:{payload.week_start}",
                "group_id": gid,
                "timestamp": now_ms,
                "payload": payload.payload,
            },
        )
    return {"delivered": delivered}
