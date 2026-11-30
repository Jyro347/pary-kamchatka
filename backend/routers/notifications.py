from fastapi import APIRouter, Depends

from backend.core.security import require_user
from backend.models.schemas import (
    AuthUser,
    ChangesResponse,
    NotificationStatusResponse,
    ReadChangesRequest,
)
from backend.services.notification_service import (
    get_changes_for_user,
    get_notification_status,
    mark_changes_read,
)

router = APIRouter(prefix="/api/v1", tags=["notifications"])


@router.get("/changes", response_model=ChangesResponse, summary="История изменений расписания группы")
async def read_changes(user: AuthUser = Depends(require_user)) -> ChangesResponse:
    return get_changes_for_user(user)


@router.post("/changes/read", summary="Отметить изменения как прочитанные")
async def mark_read(
    payload: ReadChangesRequest,
    user: AuthUser = Depends(require_user),
) -> dict[str, int]:
    return mark_changes_read(user, payload.ids)


@router.get(
    "/notifications",
    response_model=NotificationStatusResponse,
    summary="Настройки и последние уведомления пользователя",
)
async def read_notifications(
    user: AuthUser = Depends(require_user),
) -> NotificationStatusResponse:
    return get_notification_status(user)
