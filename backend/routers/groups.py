import time
from fastapi import APIRouter, Depends, HTTPException, status

from backend.core.security import require_user
from backend.core.websocket_manager import manager
from backend.models.schemas import (
    AuthUser,
    Group,
    Preferences,
    ProfileUpdateRequest,
)
from backend.services.notification_service import update_user_profile
from backend.services.schedule_service import list_groups

router = APIRouter(prefix="/api/v1", tags=["groups-and-profile"])


@router.get("/groups", response_model=list[Group], summary="Список учебных групп")
async def get_groups() -> list[Group]:
    return list_groups()


@router.patch(
    "/profile",
    summary="Обновление учебной группы и настроек уведомлений",
)
async def patch_profile(
    payload: ProfileUpdateRequest,
    user: AuthUser = Depends(require_user),
) -> dict[str, object]:
    try:
        updated_user, prefs, new_group_id = update_user_profile(user, payload)
    except ValueError as exc:
        if str(exc) == "GROUP_NOT_FOUND":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error": "Такой группы нет. Выберите группу из списка.", "code": "GROUP_NOT_FOUND"},
            ) from exc
        raise

    if new_group_id:
        await manager.update_user_group(user.id, new_group_id)

    await manager.send_to_user(
        user.id,
        {
            "type": "profile.updated",
            "entity_id": user.id,
            "group_id": updated_user.groupId,
            "timestamp": int(time.time() * 1000),
            "payload": {
                "groupId": updated_user.groupId,
                "preferences": prefs.model_dump(),
            },
        },
    )
    return {"user": updated_user.model_dump(), "preferences": prefs.model_dump()}
