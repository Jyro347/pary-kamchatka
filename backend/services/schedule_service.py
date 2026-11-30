import json
import sqlite3
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import HTTPException, status

from backend.core.database import db_session
from backend.models.schemas import (
    AdminLessonInput,
    AdminSchedule,
    AdminScheduleSaveRequest,
    AdminWeekGroup,
    AdminWeeksResponse,
    AuthUser,
    Change,
    Group,
    Lesson,
    PublicationSummary,
    Schedule,
    ScheduleOverview,
    ScheduleSource,
)
from backend.services.notification_service import get_unread_count

UTC_PLUS_12 = timezone(timedelta(hours=12))

# Standard SPO bell schedule (minutes from midnight in UTC+12)
WEEKDAY_BELLS = [
    (1, 510, 595),   # 08:30 - 09:55
    (2, 605, 690),   # 10:05 - 11:30
    (3, 720, 805),   # 12:00 - 13:25
    (4, 815, 900),   # 13:35 - 15:00
    (5, 910, 995),   # 15:10 - 16:35
    (6, 1005, 1090), # 16:45 - 18:10
    (7, 1100, 1185), # 18:20 - 19:45
]
SATURDAY_BELLS = [
    (1, 510, 590),
    (2, 600, 680),
    (3, 690, 770),
    (4, 780, 860),
    (5, 870, 950),
    (6, 960, 1040),
]


def _local_dt(ts_ms: int) -> datetime:
    return datetime.fromtimestamp(ts_ms / 1000.0, tz=UTC_PLUS_12)


def _date_key(ts_ms: int) -> str:
    return _local_dt(ts_ms).strftime("%Y-%m-%d")


def _compute_slot(starts_at: int, ends_at: int) -> Optional[int]:
    start_dt = _local_dt(starts_at)
    end_dt = _local_dt(ends_at)
    start_min = start_dt.hour * 60 + start_dt.minute
    end_min = end_dt.hour * 60 + end_dt.minute
    bells = SATURDAY_BELLS if start_dt.weekday() == 5 else WEEKDAY_BELLS
    for slot, b_start, b_end in bells:
        if b_start == start_min and b_end == end_min:
            return slot
    return None


def _week_bounds_ms(week_start: str) -> tuple[int, int]:
    try:
        dt = datetime.strptime(week_start, "%Y-%m-%d").replace(tzinfo=UTC_PLUS_12)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": "Некорректная дата начала недели.", "code": "INVALID_WEEK"},
        ) from exc
    if dt.weekday() != 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": "Неделя должна начинаться с понедельника.", "code": "INVALID_WEEK"},
        )
    start_ms = int(dt.timestamp() * 1000)
    end_ms = int((dt + timedelta(days=7)).timestamp() * 1000)
    return start_ms, end_ms


def _lesson_from_row(row: sqlite3.Row) -> Lesson:
    starts_at = int(row["starts_at"])
    ends_at = int(row["ends_at"])
    return Lesson(
        id=str(row["id"]),
        groupId=str(row["group_id"]),
        startsAt=starts_at,
        endsAt=ends_at,
        subject=str(row["subject"]),
        teacher=str(row["teacher"]),
        room=str(row["room"]) if row["room"] is not None else None,
        lessonType=str(row["lesson_type"]) if row["lesson_type"] is not None else None,
        status=str(row["status"]),  # type: ignore[arg-type]
        deliveryMode=str(row["delivery_mode"]),  # type: ignore[arg-type]
        updatedAt=int(row["updated_at"]),
        slot=_compute_slot(starts_at, ends_at),
    )


def _source_from_row(row: Optional[sqlite3.Row]) -> Optional[ScheduleSource]:
    if not row:
        return None
    week_type = row["week_type"]
    return ScheduleSource(
        mode="pdf" if row["mode"] == "pdf" else "carryover",
        sourceWeekStart=str(row["source_week_start"]),
        fileName=str(row["file_name"]) if row["file_name"] is not None else None,
        weekType=week_type if week_type in ("upper", "lower") else None,
    )


def _ensure_group(conn: sqlite3.Connection, group_id: str) -> Group:
    row = conn.execute(
        "SELECT id, name FROM groups WHERE id = ? LIMIT 1", (group_id,)
    ).fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error": "Учебная группа не найдена.", "code": "GROUP_NOT_FOUND"},
        )
    return Group(id=str(row["id"]), name=str(row["name"]))


def list_groups() -> list[Group]:
    with db_session() as conn:
        rows = conn.execute("SELECT id, name FROM groups ORDER BY id").fetchall()
    return [Group(id=str(r["id"]), name=str(r["name"])) for r in rows]


def _attach_student_metadata(
    conn: sqlite3.Connection, user_id: str, lessons: list[Lesson]
) -> list[Lesson]:
    if not lessons:
        return lessons
    ids = [lesson.id for lesson in lessons]
    placeholders = ",".join("?" for _ in ids)

    att_rows = conn.execute(
        f"SELECT lesson_id, value FROM attendance WHERE user_id = ? AND lesson_id IN ({placeholders})",
        [user_id, *ids],
    ).fetchall()
    att_map = {str(r["lesson_id"]): str(r["value"]) for r in att_rows}

    note_rows = conn.execute(
        f"SELECT lesson_id, text FROM lesson_notes WHERE user_id = ? AND lesson_id IN ({placeholders})",
        [user_id, *ids],
    ).fetchall()
    note_map = {str(r["lesson_id"]): str(r["text"]) for r in note_rows}

    chg_rows = conn.execute(
        f"""
        SELECT sc.*
        FROM schedule_changes sc
        LEFT JOIN change_archives ca ON ca.change_id = sc.id
        WHERE sc.lesson_id IN ({placeholders}) AND ca.change_id IS NULL
        ORDER BY sc.published_at DESC
        """,
        ids,
    ).fetchall()
    chg_map: dict[str, list[Change]] = {}
    subj_map = {lesson.id: lesson.subject for lesson in lessons}
    for r in chg_rows:
        lid = str(r["lesson_id"])
        chg_map.setdefault(lid, []).append(
            Change(
                id=str(r["id"]),
                lessonId=lid,
                groupId=str(r["group_id"]),
                kind=str(r["kind"]),
                before=json.loads(r["before_json"]) if r["before_json"] else None,
                after=json.loads(r["after_json"]),
                publishedAt=int(r["published_at"]),
                subject=subj_map.get(lid, ""),
            )
        )

    enriched: list[Lesson] = []
    for lesson in lessons:
        enriched.append(
            lesson.model_copy(
                update={
                    "attendance": att_map.get(lesson.id),
                    "note": note_map.get(lesson.id, ""),
                    "changes": chg_map.get(lesson.id, []),
                }
            )
        )
    return enriched


def get_student_schedule(user: AuthUser, week_start: str) -> Schedule:
    _week_bounds_ms(week_start)
    now_ms = int(time.time() * 1000)
    with db_session() as conn:
        group = _ensure_group(conn, user.groupId)
        week_row = conn.execute(
            "SELECT published, version, updated_at FROM schedule_weeks WHERE group_id = ? AND week_start = ?",
            (group.id, week_start),
        ).fetchone()
        published = bool(week_row["published"]) if week_row else False
        version = int(week_row["version"]) if week_row else 0

        lessons: list[Lesson] = []
        if published:
            l_rows = conn.execute(
                """
                SELECT l.*
                FROM lessons l
                WHERE l.group_id = ? AND l.week_start = ?
                  AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id = l.id)
                ORDER BY l.starts_at, l.id
                """,
                (group.id, week_start),
            ).fetchall()
            lessons = _attach_student_metadata(
                conn, user.id, [_lesson_from_row(r) for r in l_rows]
            )

        src_row = conn.execute(
            "SELECT * FROM schedule_week_sources WHERE group_id = ? AND week_start = ?",
            (group.id, week_start),
        ).fetchone()
        manual_row = conn.execute(
            "SELECT 1 FROM schedule_manual_weeks WHERE group_id = ? AND week_start = ?",
            (group.id, week_start),
        ).fetchone()
        withdrawn_rows = conn.execute(
            "SELECT week_start FROM schedule_week_withdrawals WHERE group_id = ?",
            (group.id,),
        ).fetchall()
        unread = get_unread_count(conn, user.id, group.id)

        pub_summary: Optional[PublicationSummary] = None
        if week_row and published:
            recent_changes = [
                c
                for lesson in lessons
                for c in (lesson.changes or [])
                if c.publishedAt >= int(week_row["updated_at"]) - 5000
            ]
            if recent_changes:
                pub_summary = PublicationSummary(
                    id=f"{group.id}:{week_start}:{version}",
                    changes=recent_changes,
                )

    return Schedule(
        group=group,
        weekStart=week_start,
        published=published,
        version=version,
        lessons=lessons,
        unread=unread,
        serverNow=now_ms,
        source=_source_from_row(src_row),
        withdrawnWeeks=[str(r["week_start"]) for r in withdrawn_rows],
        manual=bool(manual_row),
        publicationSummary=pub_summary,
    )


def get_schedule_overview(user: AuthUser) -> ScheduleOverview:
    now_ms = int(time.time() * 1000)
    window_start = now_ms - 12 * 60 * 60 * 1000
    window_end = now_ms + 14 * 24 * 60 * 60 * 1000
    with db_session() as conn:
        _ensure_group(conn, user.groupId)
        pub_row = conn.execute(
            """
            SELECT week_start, updated_at
            FROM schedule_weeks
            WHERE group_id = ? AND published = 1
            ORDER BY week_start DESC
            LIMIT 1
            """,
            (user.groupId,),
        ).fetchone()
        l_rows = conn.execute(
            """
            SELECT l.*
            FROM lessons l
            INNER JOIN schedule_weeks sw
                ON sw.group_id = l.group_id AND sw.week_start = l.week_start AND sw.published = 1
            WHERE l.group_id = ?
              AND l.ends_at >= ?
              AND l.starts_at <= ?
              AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id = l.id)
            ORDER BY l.starts_at, l.id
            LIMIT 60
            """,
            (user.groupId, window_start, window_end),
        ).fetchall()
        lessons = _attach_student_metadata(
            conn, user.id, [_lesson_from_row(r) for r in l_rows]
        )
    return ScheduleOverview(
        groupId=user.groupId,
        serverNow=now_ms,
        horizonPublished=bool(pub_row),
        publication=(
            {
                "weekStart": str(pub_row["week_start"]),
                "publishedAt": int(pub_row["updated_at"]),
            }
            if pub_row
            else None
        ),
        lessons=lessons,
    )


def get_lesson_detail(user: AuthUser, lesson_id: str) -> Lesson:
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT l.*
            FROM lessons l
            WHERE l.id = ? AND l.group_id = ?
              AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id = l.id)
            LIMIT 1
            """,
            (lesson_id, user.groupId),
        ).fetchone()
        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error": "Занятие не найдено.", "code": "LESSON_NOT_FOUND"},
            )
        enriched = _attach_student_metadata(conn, user.id, [_lesson_from_row(row)])
    return enriched[0]


def save_lesson_note(user: AuthUser, lesson_id: str, text: str) -> dict[str, Any]:
    now_ms = int(time.time() * 1000)
    with db_session() as conn:
        exists = conn.execute(
            "SELECT id FROM lessons WHERE id = ? AND group_id = ?",
            (lesson_id, user.groupId),
        ).fetchone()
        if not exists:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error": "Занятие не найдено.", "code": "LESSON_NOT_FOUND"},
            )
        cleaned = text.strip()
        if cleaned:
            conn.execute(
                """
                INSERT INTO lesson_notes (user_id, lesson_id, text, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, lesson_id) DO UPDATE SET
                    text = excluded.text,
                    updated_at = excluded.updated_at
                """,
                (user.id, lesson_id, cleaned, now_ms),
            )
        else:
            conn.execute(
                "DELETE FROM lesson_notes WHERE user_id = ? AND lesson_id = ?",
                (user.id, lesson_id),
            )
        conn.commit()
    return {"ok": True, "lessonId": lesson_id, "text": cleaned}


def save_lesson_attendance(
    user: AuthUser, lesson_id: str, value: Optional[str]
) -> dict[str, Any]:
    now_ms = int(time.time() * 1000)
    with db_session() as conn:
        row = conn.execute(
            "SELECT id, starts_at, status FROM lessons WHERE id = ? AND group_id = ?",
            (lesson_id, user.groupId),
        ).fetchone()
        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error": "Занятие не найдено.", "code": "LESSON_NOT_FOUND"},
            )
        if row["status"] == "cancelled" and value is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error": "Отменённая пара не учитывается в посещаемости.", "code": "LESSON_CANCELLED"},
            )
        if value in ("present", "absent") and now_ms < int(row["starts_at"]):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error": "«Был» и «Не был» доступны с начала пары.", "code": "TOO_EARLY"},
            )
        if value is None:
            conn.execute(
                "DELETE FROM attendance WHERE user_id = ? AND lesson_id = ?",
                (user.id, lesson_id),
            )
        else:
            conn.execute(
                """
                INSERT INTO attendance (user_id, lesson_id, value, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, lesson_id) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at
                """,
                (user.id, lesson_id, value, now_ms),
            )
        conn.commit()
    return {"ok": True, "lessonId": lesson_id, "value": value}


def list_admin_weeks(week_start: str) -> AdminWeeksResponse:
    _week_bounds_ms(week_start)
    with db_session() as conn:
        g_rows = conn.execute("SELECT id, name FROM groups ORDER BY id").fetchall()
        w_rows = conn.execute(
            "SELECT group_id, published, version FROM schedule_weeks WHERE week_start = ?",
            (week_start,),
        ).fetchall()
        w_map = {str(r["group_id"]): r for r in w_rows}

        c_rows = conn.execute(
            """
            SELECT l.group_id, COUNT(*) AS cnt
            FROM lessons l
            WHERE l.week_start = ?
              AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id = l.id)
            GROUP BY l.group_id
            """,
            (week_start,),
        ).fetchall()
        c_map = {str(r["group_id"]): int(r["cnt"]) for r in c_rows}

        s_rows = conn.execute(
            "SELECT * FROM schedule_week_sources WHERE week_start = ?",
            (week_start,),
        ).fetchall()
        s_map = {str(r["group_id"]): r for r in s_rows}

    result: list[AdminWeekGroup] = []
    for g in g_rows:
        gid = str(g["id"])
        w = w_map.get(gid)
        published = bool(w["published"]) if w else False
        result.append(
            AdminWeekGroup(
                id=gid,
                name=str(g["name"]),
                published=published,
                version=int(w["version"]) if w else 0,
                lessonCount=c_map.get(gid, 0) if published else 0,
                source=_source_from_row(s_map.get(gid)),
            )
        )
    return AdminWeeksResponse(groups=result)


def _read_admin_schedule_conn(
    conn: sqlite3.Connection, group_id: str, week_start: str
) -> AdminSchedule:
    group = _ensure_group(conn, group_id)
    w_row = conn.execute(
        "SELECT published, version FROM schedule_weeks WHERE group_id = ? AND week_start = ?",
        (group_id, week_start),
    ).fetchone()
    published = bool(w_row["published"]) if w_row else False
    version = int(w_row["version"]) if w_row else 0
    lessons: list[Lesson] = []
    if published:
        l_rows = conn.execute(
            """
            SELECT l.*
            FROM lessons l
            WHERE l.group_id = ? AND l.week_start = ?
              AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id = l.id)
            ORDER BY l.starts_at, l.id
            """,
            (group_id, week_start),
        ).fetchall()
        lessons = [_lesson_from_row(r) for r in l_rows]
    src_row = conn.execute(
        "SELECT * FROM schedule_week_sources WHERE group_id = ? AND week_start = ?",
        (group_id, week_start),
    ).fetchone()
    manual_row = conn.execute(
        "SELECT 1 FROM schedule_manual_weeks WHERE group_id = ? AND week_start = ?",
        (group_id, week_start),
    ).fetchone()
    return AdminSchedule(
        group=group,
        weekStart=week_start,
        published=published,
        version=version,
        lessons=lessons,
        source=_source_from_row(src_row),
        manual=bool(manual_row),
    )


def get_admin_schedule(group_id: str, week_start: str) -> AdminSchedule:
    _week_bounds_ms(week_start)
    with db_session() as conn:
        return _read_admin_schedule_conn(conn, group_id, week_start)


def _diff_kind(before: Lesson, after: Lesson) -> str:
    if before.status != after.status:
        return "cancelled" if after.status == "cancelled" else "restored"
    if before.startsAt != after.startsAt or before.endsAt != after.endsAt:
        if _date_key(before.startsAt) != _date_key(after.startsAt):
            return "moved"
        return "time_changed"
    if before.subject != after.subject:
        return "subject_changed"
    if before.teacher != after.teacher:
        return "teacher_changed"
    if before.deliveryMode != after.deliveryMode:
        return "remote" if after.deliveryMode == "remote" else "onsite"
    if before.room != after.room:
        return "room_changed"
    if before.lessonType != after.lessonType:
        return "type_changed"
    return "unchanged"


def _ws_event_type(kind: str) -> str:
    mapping = {
        "added": "lesson.added",
        "cancelled": "lesson.cancelled",
        "restored": "lesson.restored",
        "moved": "lesson.moved",
        "time_changed": "lesson.time_changed",
        "room_changed": "lesson.room_changed",
        "teacher_changed": "lesson.teacher_changed",
        "remote": "lesson.delivery_changed",
        "onsite": "lesson.delivery_changed",
        "subject_changed": "lesson.updated",
        "type_changed": "lesson.updated",
    }
    return mapping.get(kind, "lesson.updated")


def _validate_lesson_in_week(lesson: AdminLessonInput, week_start: str) -> None:
    start_ms, end_ms = _week_bounds_ms(week_start)
    if (
        lesson.startsAt < start_ms
        or lesson.endsAt > end_ms
        or _date_key(lesson.startsAt) != _date_key(lesson.endsAt - 1)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "error": "Пара должна целиком находиться в одном дне выбранной недели по Камчатке (UTC+12).",
                "code": "LESSON_WEEK",
            },
        )
    if _local_dt(lesson.startsAt).weekday() == 6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "error": "Учебное расписание доступно с понедельника по субботу.",
                "code": "LESSON_DAY",
            },
        )


def save_admin_schedule(
    admin_id: str, payload: AdminScheduleSaveRequest
) -> tuple[AdminSchedule, list[dict[str, Any]]]:
    for item in payload.changes:
        _validate_lesson_in_week(item, payload.weekStart)

    submitted_ids = [item.id for item in payload.changes if item.id]
    if len(set(submitted_ids)) != len(submitted_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": "Одна пара не может быть изменена дважды в одном запросе.", "code": "DUPLICATE_LESSON"},
        )

    now_ms = int(time.time() * 1000)
    events: list[dict[str, Any]] = []

    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        try:
            actor = conn.execute(
                "SELECT role FROM users WHERE id = ?", (admin_id,)
            ).fetchone()
            if not actor or actor["role"] != "admin":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={"error": "Этот раздел доступен только администратору.", "code": "FORBIDDEN"},
                )
            current = _read_admin_schedule_conn(conn, payload.groupId, payload.weekStart)
            if current.version != payload.version:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "error": "Расписание уже изменилось. Обновите неделю и проверьте изменения перед сохранением.",
                        "code": "SCHEDULE_CONFLICT",
                    },
                )

            previous_map = {lesson.id: lesson for lesson in current.lessons}
            updates: list[tuple[Optional[Lesson], Lesson, str]] = []
            for item in payload.changes:
                before = previous_map.get(item.id) if item.id else None
                if item.id and before is None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail={"error": "Пара не относится к выбранной группе и неделе.", "code": "LESSON_SCOPE"},
                    )
                lesson_id = before.id if before else str(uuid.uuid4())
                after = Lesson(
                    id=lesson_id,
                    groupId=payload.groupId,
                    startsAt=item.startsAt,
                    endsAt=item.endsAt,
                    subject=item.subject.strip(),
                    teacher=item.teacher.strip(),
                    room=item.room.strip() if item.room else None,
                    lessonType=item.lessonType.strip() if item.lessonType else None,
                    status=item.status,
                    deliveryMode=item.deliveryMode,
                    updatedAt=now_ms,
                    slot=_compute_slot(item.startsAt, item.endsAt),
                )
                kind = _diff_kind(before, after) if before else "added"
                updates.append((before, after, kind))

            changed = [u for u in updates if u[2] != "unchanged"]
            if not changed:
                conn.rollback()
                return current, []

            resulting = dict(previous_map)
            for _, after, _ in updates:
                resulting[after.id] = after

            for before, after, _ in changed:
                if after.status != "scheduled":
                    continue
                if (
                    before
                    and before.status == "scheduled"
                    and before.startsAt == after.startsAt
                    and before.endsAt == after.endsAt
                ):
                    continue
                for peer in resulting.values():
                    if (
                        peer.id != after.id
                        and peer.status == "scheduled"
                        and after.startsAt < peer.endsAt
                        and after.endsAt > peer.startsAt
                    ):
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail={
                                "error": "В это время у группы уже есть пара. Выберите свободное время или отмените пересекающуюся пару.",
                                "code": "LESSON_OVERLAP",
                            },
                        )

            conn.execute(
                """
                INSERT INTO schedule_weeks (id, group_id, week_start, published, version, updated_at)
                VALUES (?, ?, ?, 1, 1, ?)
                ON CONFLICT(group_id, week_start) DO UPDATE SET
                    published = 1,
                    version = version + 1,
                    updated_at = excluded.updated_at
                """,
                (str(uuid.uuid4()), payload.groupId, payload.weekStart, now_ms),
            )

            for before, after, kind in changed:
                if before:
                    cur = conn.execute(
                        """
                        UPDATE lessons
                        SET starts_at=?, ends_at=?, subject=?, teacher=?, room=?, lesson_type=?,
                            status=?, delivery_mode=?, updated_at=?
                        WHERE id=? AND group_id=? AND week_start=?
                        """,
                        (
                            after.startsAt,
                            after.endsAt,
                            after.subject,
                            after.teacher,
                            after.room,
                            after.lessonType,
                            after.status,
                            after.deliveryMode,
                            now_ms,
                            after.id,
                            payload.groupId,
                            payload.weekStart,
                        ),
                    )
                    if cur.rowcount != 1:
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail={"error": "Конфликт обновления пары.", "code": "SCHEDULE_CONFLICT"},
                        )
                else:
                    conn.execute(
                        """
                        INSERT INTO lessons (id, group_id, week_start, starts_at, ends_at, subject, teacher,
                                             room, lesson_type, status, delivery_mode, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            after.id,
                            payload.groupId,
                            payload.weekStart,
                            after.startsAt,
                            after.endsAt,
                            after.subject,
                            after.teacher,
                            after.room,
                            after.lessonType,
                            after.status,
                            after.deliveryMode,
                            now_ms,
                            now_ms,
                        ),
                    )
                # Normalize kind for schedule_changes table (keep 'time_changed' compatible with Next.js)
                db_kind = "time_changed" if kind == "moved" else kind
                conn.execute(
                    """
                    INSERT INTO schedule_changes (id, lesson_id, group_id, kind, before_json, after_json, published_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        after.id,
                        payload.groupId,
                        db_kind,
                        json.dumps(before.model_dump(exclude={"slot", "attendance", "note", "changes"}))
                        if before
                        else None,
                        json.dumps(after.model_dump(exclude={"slot", "attendance", "note", "changes"})),
                        now_ms,
                    ),
                )

            conn.execute(
                """
                INSERT INTO schedule_manual_weeks (group_id, week_start, updated_by, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(group_id, week_start) DO UPDATE SET
                    updated_by = excluded.updated_by,
                    updated_at = excluded.updated_at
                """,
                (payload.groupId, payload.weekStart, admin_id, now_ms),
            )
            conn.execute(
                "DELETE FROM schedule_week_withdrawals WHERE group_id = ? AND week_start = ?",
                (payload.groupId, payload.weekStart),
            )

            updated_schedule = _read_admin_schedule_conn(
                conn, payload.groupId, payload.weekStart
            )
            conn.commit()
        except Exception:
            if conn.in_transaction:
                conn.rollback()
            raise

    for before, after, kind in changed:
        events.append(
            {
                "type": _ws_event_type(kind),
                "entity_id": after.id,
                "group_id": payload.groupId,
                "version": updated_schedule.version,
                "timestamp": now_ms,
                "payload": {
                    "kind": kind,
                    "weekStart": payload.weekStart,
                    "subject": after.subject,
                    "lesson": after.model_dump(),
                    "before": before.model_dump() if before else None,
                },
            }
        )

    events.append(
        {
            "type": "schedule.updated",
            "entity_id": f"{payload.groupId}:{payload.weekStart}",
            "group_id": payload.groupId,
            "version": updated_schedule.version,
            "timestamp": now_ms,
            "payload": {
                "weekStart": payload.weekStart,
                "groupName": updated_schedule.group.name,
                "changedCount": len(changed),
            },
        }
    )

    return updated_schedule, events
