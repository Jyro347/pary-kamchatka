import hashlib
import os
import sqlite3
import tempfile
import time
import uuid
from pathlib import Path
from typing import Iterator

import pytest
from fastapi.testclient import TestClient

from backend.config import settings
from backend.core.database import connect_db
from backend.main import app


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _init_test_db(db_path: str) -> dict[str, str]:
    conn = sqlite3.connect(db_path)
    conn.executescript(
        """
        PRAGMA foreign_keys = ON;
        CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE users (
            id TEXT PRIMARY KEY,
            login TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'student',
            group_id TEXT NOT NULL REFERENCES groups(id),
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            login_change_required INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE schedule_weeks (
            id TEXT PRIMARY KEY,
            group_id TEXT NOT NULL REFERENCES groups(id),
            week_start TEXT NOT NULL,
            published INTEGER NOT NULL DEFAULT 0,
            version INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL,
            UNIQUE(group_id, week_start)
        );
        CREATE TABLE schedule_manual_weeks (
            group_id TEXT NOT NULL REFERENCES groups(id),
            week_start TEXT NOT NULL,
            updated_by TEXT NOT NULL REFERENCES users(id),
            updated_at INTEGER NOT NULL,
            PRIMARY KEY(group_id, week_start)
        );
        CREATE TABLE schedule_week_sources (
            group_id TEXT NOT NULL,
            week_start TEXT NOT NULL,
            mode TEXT NOT NULL,
            source_week_start TEXT NOT NULL,
            file_name TEXT,
            week_type TEXT,
            draft_id TEXT,
            PRIMARY KEY(group_id, week_start)
        );
        CREATE TABLE schedule_week_withdrawals (
            group_id TEXT NOT NULL,
            week_start TEXT NOT NULL,
            PRIMARY KEY(group_id, week_start)
        );
        CREATE TABLE lessons (
            id TEXT PRIMARY KEY,
            group_id TEXT NOT NULL REFERENCES groups(id),
            week_start TEXT NOT NULL,
            starts_at INTEGER NOT NULL,
            ends_at INTEGER NOT NULL,
            subject TEXT NOT NULL,
            teacher TEXT NOT NULL,
            room TEXT,
            lesson_type TEXT,
            status TEXT NOT NULL DEFAULT 'scheduled',
            delivery_mode TEXT NOT NULL DEFAULT 'onsite',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE attendance (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            lesson_id TEXT NOT NULL REFERENCES lessons(id),
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY(user_id, lesson_id)
        );
        CREATE TABLE lesson_notes (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            lesson_id TEXT NOT NULL REFERENCES lessons(id),
            text TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY(user_id, lesson_id)
        );
        CREATE TABLE notification_preferences (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            before_lesson INTEGER NOT NULL DEFAULT 0,
            lesson_start INTEGER NOT NULL DEFAULT 0,
            schedule_changes INTEGER NOT NULL DEFAULT 0,
            cancellations INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE schedule_changes (
            id TEXT PRIMARY KEY,
            lesson_id TEXT NOT NULL REFERENCES lessons(id),
            group_id TEXT NOT NULL REFERENCES groups(id),
            kind TEXT NOT NULL,
            before_json TEXT,
            after_json TEXT NOT NULL,
            published_at INTEGER NOT NULL
        );
        CREATE TABLE change_reads (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            group_id TEXT NOT NULL REFERENCES groups(id),
            change_id TEXT NOT NULL REFERENCES schedule_changes(id) ON DELETE CASCADE,
            read_at INTEGER NOT NULL,
            PRIMARY KEY(user_id, group_id, change_id)
        );
        CREATE TABLE lesson_archives (
            lesson_id TEXT PRIMARY KEY REFERENCES lessons(id),
            reason TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE change_archives (
            change_id TEXT PRIMARY KEY REFERENCES schedule_changes(id),
            reason TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        """
    )

    now = int(time.time() * 1000)
    expires = now + 86_400_000

    conn.execute("INSERT INTO groups (id, name) VALUES ('g1', 'ИС-21'), ('g2', 'ИС-22')")

    admin_id = "user-admin"
    student1_id = "user-student-1"
    student2_id = "user-student-2"

    conn.executemany(
        "INSERT INTO users (id, login, password_hash, role, group_id, created_at, updated_at, login_change_required) VALUES (?, ?, 'hash', ?, ?, ?, ?, 0)",
        [
            (admin_id, "ADMIN", "admin", "g1", now, now),
            (student1_id, "STUDENT1", "student", "g1", now, now),
            (student2_id, "STUDENT2", "student", "g2", now, now),
        ],
    )

    admin_token = "A" * 43
    student1_token = "B" * 43
    student2_token = "C" * 43

    conn.executemany(
        "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
        [
            (str(uuid.uuid4()), admin_id, _hash_token(admin_token), expires, now),
            (str(uuid.uuid4()), student1_id, _hash_token(student1_token), expires, now),
            (str(uuid.uuid4()), student2_id, _hash_token(student2_token), expires, now),
        ],
    )

    # Monday 2026-11-23 in UTC+12: 2026-11-23 08:30+12:00 = 2026-11-22 20:30:00Z
    # 2026-11-22T20:30:00Z in ms = 1795379400000
    # Let's compute dynamically to be 100% exact
    from datetime import datetime, timedelta, timezone

    tz12 = timezone(timedelta(hours=12))
    mon = datetime(2026, 11, 23, 8, 30, tzinfo=tz12)
    starts_at = int(mon.timestamp() * 1000)
    ends_at = int((mon + timedelta(minutes=85)).timestamp() * 1000)

    conn.execute(
        "INSERT INTO schedule_weeks (id, group_id, week_start, published, version, updated_at) VALUES ('w1', 'g1', '2026-11-23', 1, 1, ?)",
        (now,),
    )
    conn.execute(
        """
        INSERT INTO lessons (id, group_id, week_start, starts_at, ends_at, subject, teacher, room, lesson_type, status, delivery_mode, created_at, updated_at)
        VALUES ('lesson-1', 'g1', '2026-11-23', ?, ?, 'Математика', 'Иванов И.И.', '204', 'Лекция', 'scheduled', 'onsite', ?, ?)
        """,
        (starts_at, ends_at, now, now),
    )

    conn.commit()
    conn.close()

    return {
        "admin_token": admin_token,
        "student1_token": student1_token,
        "student2_token": student2_token,
        "week_start": "2026-11-23",
        "starts_at": str(starts_at),
        "ends_at": str(ends_at),
    }


@pytest.fixture()
def test_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[dict[str, str]]:
    db_file = str(tmp_path / "test_pary.db")
    tokens = _init_test_db(db_file)
    monkeypatch.setattr(settings, "database_url", f"file:{db_file}")
    monkeypatch.setattr(settings, "turso_database_url", "")
    monkeypatch.setattr(settings, "turso_auth_token", "")
    monkeypatch.setattr(settings, "app_env", "development")
    yield tokens


@pytest.fixture()
def client(test_env: dict[str, str]) -> TestClient:
    return TestClient(app)
