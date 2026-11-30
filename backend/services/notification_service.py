import json
import sqlite3
import time
from typing import Optional

from backend.core.database import db_session
from backend.models.schemas import (
    AuthUser,
    Change,
    ChangesResponse,
    NotificationStatusResponse,
    Preferences,
    ProfileUpdateRequest,
)


def _change_from_row(row: sqlite3.Row) -> Change:
    before_raw = row["before_json"]
    after_raw = row["after_json"]
    return Change(
        id=str(row["id"]),
        lessonId=str(row["lesson_id"]),
        groupId=str(row["group_id"]),
        kind=str(row["kind"]),
        before=json.loads(before_raw) if before_raw else None,
        after=json.loads(after_raw),
        publishedAt=int(row["published_at"]),
        subject=str(row["subject"]),
    )


def get_unread_count(conn: sqlite3.Connection, user_id: str, group_id: str) -> int:
    row = conn.execute(
        """
        SELECT COUNT(*) AS cnt
        FROM schedule_changes sc
        LEFT JOIN change_archives ca ON ca.change_id = sc.id
        LEFT JOIN lesson_archives la ON la.lesson_id = sc.lesson_id
        LEFT JOIN change_reads cr
            ON cr.change_id = sc.id AND cr.user_id = ? AND cr.group_id = ?
        WHERE sc.group_id = ?
          AND cr.change_id IS NULL
          AND ca.change_id IS NULL
          AND la.lesson_id IS NULL
        """,
        (user_id, group_id, group_id),
    ).fetchone()
    return int(row["cnt"]) if row else 0


def get_changes_for_user(user: AuthUser, limit: int = 100) -> ChangesResponse:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT sc.*, l.subject
            FROM schedule_changes sc
            INNER JOIN lessons l ON l.id = sc.lesson_id
            LEFT JOIN change_archives ca ON ca.change_id = sc.id
            LEFT JOIN lesson_archives la ON la.lesson_id = l.id
            WHERE sc.group_id = ?
              AND ca.change_id IS NULL
              AND la.lesson_id IS NULL
            ORDER BY sc.published_at DESC, sc.id DESC
            LIMIT ?
            """,
            (user.groupId, limit),
        ).fetchall()
        unread = get_unread_count(conn, user.id, user.groupId)
    return ChangesResponse(changes=[_change_from_row(r) for r in rows], unread=unread)


def mark_changes_read(user: AuthUser, change_ids: list[str]) -> dict[str, int]:
    if not change_ids:
        return {"marked": 0, "unread": 0}
    now_ms = int(time.time() * 1000)
    with db_session() as conn:
        placeholders = ",".join("?" for _ in change_ids)
        valid_rows = conn.execute(
            f"""
            SELECT id FROM schedule_changes
            WHERE group_id = ? AND id IN ({placeholders})
            """,
            [user.groupId, *change_ids],
        ).fetchall()
        for row in valid_rows:
            conn.execute(
                """
                INSERT OR IGNORE INTO change_reads (user_id, group_id, change_id, read_at)
                VALUES (?, ?, ?, ?)
                """,
                (user.id, user.groupId, str(row["id"]), now_ms),
            )
        conn.commit()
        unread = get_unread_count(conn, user.id, user.groupId)
    return {"marked": len(valid_rows), "unread": unread}


def get_preferences(conn: sqlite3.Connection, user_id: str) -> Preferences:
    row = conn.execute(
        """
        SELECT before_lesson, lesson_start, schedule_changes, cancellations
        FROM notification_preferences
        WHERE user_id = ?
        LIMIT 1
        """,
        (user_id,),
    ).fetchone()
    if not row:
        return Preferences()
    return Preferences(
        beforeLesson=bool(row["before_lesson"]),
        lessonStart=bool(row["lesson_start"]),
        scheduleChanges=bool(row["schedule_changes"]),
        cancellations=bool(row["cancellations"]),
    )


def get_notification_status(user: AuthUser) -> NotificationStatusResponse:
    with db_session() as conn:
        prefs = get_preferences(conn, user.id)
        unread = get_unread_count(conn, user.id, user.groupId)
        rows = conn.execute(
            """
            SELECT sc.*, l.subject
            FROM schedule_changes sc
            INNER JOIN lessons l ON l.id = sc.lesson_id
            LEFT JOIN change_archives ca ON ca.change_id = sc.id
            LEFT JOIN lesson_archives la ON la.lesson_id = l.id
            WHERE sc.group_id = ?
              AND ca.change_id IS NULL
              AND la.lesson_id IS NULL
            ORDER BY sc.published_at DESC
            LIMIT 10
            """,
            (user.groupId,),
        ).fetchall()
    return NotificationStatusResponse(
        preferences=prefs,
        unread=unread,
        recentChanges=[_change_from_row(r) for r in rows],
    )


def update_user_profile(
    user: AuthUser, payload: ProfileUpdateRequest
) -> tuple[AuthUser, Preferences, Optional[str]]:
    now_ms = int(time.time() * 1000)
    new_group_id: Optional[str] = None
    with db_session() as conn:
        if payload.groupId is not None:
            grp = conn.execute(
                "SELECT id FROM groups WHERE id = ?", (payload.groupId,)
            ).fetchone()
            if not grp:
                raise ValueError("GROUP_NOT_FOUND")
            conn.execute(
                "UPDATE users SET group_id = ?, updated_at = ? WHERE id = ?",
                (payload.groupId, now_ms, user.id),
            )
            new_group_id = payload.groupId
        if payload.preferences is not None:
            p = payload.preferences
            conn.execute(
                """
                INSERT INTO notification_preferences (user_id, before_lesson, lesson_start, schedule_changes, cancellations)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    before_lesson = excluded.before_lesson,
                    lesson_start = excluded.lesson_start,
                    schedule_changes = excluded.schedule_changes,
                    cancellations = excluded.cancellations
                """,
                (
                    user.id,
                    int(p.beforeLesson),
                    int(p.lessonStart),
                    int(p.scheduleChanges),
                    int(p.cancellations),
                ),
            )
        conn.commit()
        u_row = conn.execute(
            "SELECT id, login, role, group_id, created_at, login_change_required FROM users WHERE id = ?",
            (user.id,),
        ).fetchone()
        prefs = get_preferences(conn, user.id)
    updated_user = AuthUser(
        id=str(u_row["id"]),
        login=str(u_row["login"]),
        role=str(u_row["role"]),
        groupId=str(u_row["group_id"]),
        createdAt=int(u_row["created_at"]),
        loginChangeRequired=bool(u_row["login_change_required"]),
    )
    return updated_user, prefs, new_group_id
