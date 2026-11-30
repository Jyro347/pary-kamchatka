from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, Query

from backend.core.security import require_user
from backend.models.schemas import (
    AttendanceUpdateRequest,
    AuthUser,
    Lesson,
    NoteUpdateRequest,
    Schedule,
    ScheduleOverview,
)
from backend.services.schedule_service import (
    UTC_PLUS_12,
    get_lesson_detail,
    get_schedule_overview,
    get_student_schedule,
    save_lesson_attendance,
    save_lesson_note,
)

router = APIRouter(prefix="/api/v1", tags=["schedule"])


def _current_week_start() -> str:
    now = datetime.now(tz=UTC_PLUS_12)
    monday = now - timedelta(days=now.weekday())
    return monday.strftime("%Y-%m-%d")


@router.get("/schedule", response_model=Schedule, summary="Расписание группы на неделю")
async def read_schedule(
    week: str = Query(default_factory=_current_week_start),
    user: AuthUser = Depends(require_user),
) -> Schedule:
    return get_student_schedule(user, week)


@router.get(
    "/schedule/overview",
    response_model=ScheduleOverview,
    summary="Ближайшие пары и статус публикации",
)
async def read_schedule_overview(
    user: AuthUser = Depends(require_user),
) -> ScheduleOverview:
    return get_schedule_overview(user)


@router.get(
    "/lessons/{lesson_id}",
    response_model=Lesson,
    summary="Подробная информация о занятии",
)
async def read_lesson(
    lesson_id: str,
    user: AuthUser = Depends(require_user),
) -> Lesson:
    return get_lesson_detail(user, lesson_id)


@router.patch(
    "/lessons/{lesson_id}/note",
    summary="Сохранение личной заметки к занятию",
)
async def update_lesson_note(
    lesson_id: str,
    payload: NoteUpdateRequest,
    user: AuthUser = Depends(require_user),
) -> dict[str, object]:
    return save_lesson_note(user, lesson_id, payload.text)


@router.patch(
    "/lessons/{lesson_id}/attendance",
    summary="Сохранение личной отметки посещаемости",
)
async def update_lesson_attendance(
    lesson_id: str,
    payload: AttendanceUpdateRequest,
    user: AuthUser = Depends(require_user),
) -> dict[str, object]:
    return save_lesson_attendance(user, lesson_id, payload.value)
