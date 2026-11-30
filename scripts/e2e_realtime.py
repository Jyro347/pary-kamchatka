import hashlib
import json
import os
import secrets
import sqlite3
import time
import urllib.request
import uuid
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE_WEB = os.environ.get("PARY_E2E_WEB", "http://localhost:3130")
BASE_API = os.environ.get("PARY_E2E_API", "http://localhost:8130")
DB_PATH = Path(__file__).resolve().parent.parent / ".data" / "pary-audit-test.db"
SCREENSHOTS_DIR = Path(__file__).resolve().parent.parent / "docs" / "screenshots" / "audit"


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _create_e2e_users() -> dict[str, str]:
    now = int(time.time() * 1000)
    expires = now + 3_600_000
    conn = sqlite3.connect(str(DB_PATH))
    admin_id = f"e2e-admin-{uuid.uuid4().hex[:8]}"
    st1_id = f"e2e-st1-{uuid.uuid4().hex[:8]}"
    st2_id = f"e2e-st2-{uuid.uuid4().hex[:8]}"
    admin_token = secrets.token_urlsafe(32)
    st1_token = secrets.token_urlsafe(32)
    st2_token = secrets.token_urlsafe(32)

    conn.executemany(
        """
        INSERT INTO users (id, login, password_hash, role, group_id, created_at, updated_at, login_change_required)
        VALUES (?, ?, 'e2e-hash', ?, ?, ?, ?, 0)
        """,
        [
            (admin_id, f"E2E_ADMIN_{now}", "admin", "g26-d", now, now),
            (st1_id, f"E2E_ST1_{now}", "student", "g26-d", now, now),
            (st2_id, f"E2E_ST2_{now}", "student", "g26-ib", now, now),
        ],
    )
    conn.executemany(
        "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
        [
            (str(uuid.uuid4()), admin_id, _hash_token(admin_token), expires, now),
            (str(uuid.uuid4()), st1_id, _hash_token(st1_token), expires, now),
            (str(uuid.uuid4()), st2_id, _hash_token(st2_token), expires, now),
        ],
    )
    conn.commit()
    conn.close()
    return {
        "admin_id": admin_id,
        "st1_id": st1_id,
        "st2_id": st2_id,
        "admin_token": admin_token,
        "st1_token": st1_token,
        "st2_token": st2_token,
    }


def _cleanup_e2e_users(ids: dict[str, str]) -> None:
    conn = sqlite3.connect(str(DB_PATH))
    conn.execute(
        "DELETE FROM users WHERE id IN (?, ?, ?)",
        (ids["admin_id"], ids["st1_id"], ids["st2_id"]),
    )
    conn.commit()
    conn.close()


def main() -> None:
    SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
    users = _create_e2e_users()

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path=os.environ.get("PARY_E2E_CHROMIUM"))

            # 1. Swagger UI screenshot
            swagger_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            swagger_page = swagger_ctx.new_page()
            swagger_page.goto(f"{BASE_API}/docs", wait_until="networkidle")
            swagger_page.wait_for_selector(".swagger-ui .opblock", timeout=15000)
            swagger_page.screenshot(path=str(SCREENSHOTS_DIR / "01-swagger-ui.png"))
            swagger_ctx.close()

            # 2. Student 1 context (group g26-d)
            st1_ctx = browser.new_context(viewport={"width": 1280, "height": 860})
            st1_ctx.add_cookies(
                [
                    {
                        "name": "pary_session",
                        "value": users["st1_token"],
                        "domain": "localhost",
                        "path": "/",
                        "httpOnly": True,
                        "sameSite": "Lax",
                    }
                ]
            )
            st1_page = st1_ctx.new_page()
            st1_reloads = 0

            def on_load(_):
                nonlocal st1_reloads
                st1_reloads += 1

            st1_ws_frames: list[dict] = []

            def attach_ws_listener(ws):
                def on_msg(payload):
                    try:
                        st1_ws_frames.append(json.loads(payload))
                    except Exception:
                        pass

                ws.on("framereceived", on_msg)

            st1_page.on("websocket", attach_ws_listener)

            st1_api_calls: list[str] = []
            st1_page.on(
                "response",
                lambda res: st1_api_calls.append(res.url)
                if f"{BASE_API}/api/v1/" in res.url and res.status == 200
                else None,
            )

            st1_page.goto(f"{BASE_WEB}/?date=2026-11-23", wait_until="domcontentloaded")
            st1_page.wait_for_selector("section.schedule-view[data-realtime='connected']", timeout=15000)
            # Dismiss first-visit UpdateAnnouncement modal if present
            if st1_page.locator(".dialog-backdrop").count() > 0:
                st1_page.keyboard.press("Escape")
                st1_page.wait_for_timeout(300)
            # Select Monday 23 (which has scheduled lessons) so cards are active and non-inert
            active_lesson = st1_page.locator("[data-lesson-id]:not([inert] [data-lesson-id]):visible").first
            active_lesson.wait_for(state="visible", timeout=15000)
            st1_page.screenshot(path=str(SCREENSHOTS_DIR / "02-schedule-main.png"))

            # Reset reload counter after initial load
            st1_page.on("load", on_load)

            # Open Lesson Detail (Screen 2)
            active_lesson.click()
            st1_page.wait_for_selector(".lesson-detail", timeout=10000)
            st1_page.wait_for_timeout(400)
            st1_page.screenshot(path=str(SCREENSHOTS_DIR / "03-lesson-detail.png"))
            st1_page.keyboard.press("Escape")
            st1_page.wait_for_timeout(300)

            # Open History / Changes (Screen 3)
            history_btn = st1_page.locator("button:has-text('Изменения'):visible, button[aria-label='История изменений']:visible").first
            history_btn.click()
            st1_page.wait_for_timeout(500)
            st1_page.screenshot(path=str(SCREENSHOTS_DIR / "04-changes-history.png"))
            st1_page.keyboard.press("Escape")
            st1_page.wait_for_timeout(300)

            # 3. Student 2 context (group g26-ib) for privacy isolation
            st2_ctx = browser.new_context(viewport={"width": 1280, "height": 860})
            st2_ctx.add_cookies(
                [
                    {
                        "name": "pary_session",
                        "value": users["st2_token"],
                        "domain": "localhost",
                        "path": "/",
                        "httpOnly": True,
                        "sameSite": "Lax",
                    }
                ]
            )
            st2_page = st2_ctx.new_page()
            st2_ws_frames: list[dict] = []
            st2_page.on(
                "websocket",
                lambda ws: ws.on(
                    "framereceived",
                    lambda payload: st2_ws_frames.append(json.loads(payload))
                    if str(payload).startswith("{")
                    else None,
                ),
            )
            st2_page.goto(BASE_WEB, wait_until="networkidle")
            st2_page.wait_for_selector("section.schedule-view[data-realtime='connected']", timeout=15000)

            # 4. Admin context
            admin_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            admin_ctx.add_cookies(
                [
                    {
                        "name": "pary_session",
                        "value": users["admin_token"],
                        "domain": "localhost",
                        "path": "/",
                        "httpOnly": True,
                        "sameSite": "Lax",
                    }
                ]
            )
            admin_page = admin_ctx.new_page()
            admin_page.goto(f"{BASE_WEB}/admin", wait_until="networkidle")
            admin_page.wait_for_selector("h1", timeout=15000)
            admin_page.wait_for_timeout(800)
            admin_page.screenshot(path=str(SCREENSHOTS_DIR / "05-admin-panel.png"))

            # Fetch current g26-d schedule from FastAPI as admin and cancel the first scheduled lesson
            req = urllib.request.Request(
                f"{BASE_API}/api/v1/admin/schedule?groupId=g26-d&weekStart=2026-11-23",
                headers={"Authorization": f"Bearer {users['admin_token']}"},
            )
            with urllib.request.urlopen(req) as resp:
                admin_sched = json.loads(resp.read().decode("utf-8"))

            lessons = admin_sched["lessons"]
            target_idx = next(i for i, l in enumerate(lessons) if l["status"] == "scheduled")
            original_status = lessons[target_idx]["status"]
            target_subject = lessons[target_idx]["subject"]

            # Cancel via FastAPI PATCH /api/v1/admin/schedule
            lessons[target_idx]["status"] = "cancelled"
            patch_body = json.dumps(
                {
                    "groupId": "g26-d",
                    "weekStart": "2026-11-23",
                    "version": admin_sched["version"],
                    "changes": [
                        {
                            "id": l["id"],
                            "startsAt": l["startsAt"],
                            "endsAt": l["endsAt"],
                            "subject": l["subject"],
                            "teacher": l["teacher"],
                            "room": l["room"],
                            "lessonType": l["lessonType"],
                            "status": l["status"],
                            "deliveryMode": l["deliveryMode"],
                        }
                        for l in lessons
                    ],
                }
            ).encode("utf-8")

            patch_req = urllib.request.Request(
                f"{BASE_API}/api/v1/admin/schedule",
                data=patch_body,
                method="PATCH",
                headers={
                    "Authorization": f"Bearer {users['admin_token']}",
                    "Content-Type": "application/json",
                },
            )
            with urllib.request.urlopen(patch_req) as resp:
                updated_sched = json.loads(resp.read().decode("utf-8"))

            # Wait for Student 1 UI to reflect cancellation WITHOUT reload
            st1_page.locator(".badge-cancelled:visible").first.wait_for(state="visible", timeout=8000)
            st1_page.wait_for_timeout(400)
            st1_page.screenshot(path=str(SCREENSHOTS_DIR / "06-realtime-student-updated.png"))

            # Verify assertions
            assert st1_reloads == 0, f"Expected 0 reloads, got {st1_reloads}"
            assert any(
                f.get("type") == "lesson.cancelled" and f.get("group_id") == "g26-d"
                for f in st1_ws_frames
            ), f"Student 1 did not receive lesson.cancelled WS frame: {st1_ws_frames}"
            assert not any(
                f.get("type") == "lesson.cancelled" for f in st2_ws_frames
            ), f"Student 2 (g26-ib) leaked private g26-d event: {st2_ws_frames}"

            # Restore original lesson status so DB stays clean
            lessons[target_idx]["status"] = original_status
            restore_body = json.dumps(
                {
                    "groupId": "g26-d",
                    "weekStart": "2026-11-23",
                    "version": updated_sched["version"],
                    "changes": [
                        {
                            "id": l["id"],
                            "startsAt": l["startsAt"],
                            "endsAt": l["endsAt"],
                            "subject": l["subject"],
                            "teacher": l["teacher"],
                            "room": l["room"],
                            "lessonType": l["lessonType"],
                            "status": l["status"],
                            "deliveryMode": l["deliveryMode"],
                        }
                        for l in lessons
                    ],
                }
            ).encode("utf-8")
            restore_req = urllib.request.Request(
                f"{BASE_API}/api/v1/admin/schedule",
                data=restore_body,
                method="PATCH",
                headers={
                    "Authorization": f"Bearer {users['admin_token']}",
                    "Content-Type": "application/json",
                },
            )
            with urllib.request.urlopen(restore_req):
                pass

            print("E2E REALTIME CHECK PASSED:")
            print(f"  - FastAPI calls observed on Student 1: {len(set(st1_api_calls))} unique endpoints")
            print(f"  - Cancelled & restored subject: {target_subject}")
            print(f"  - Student 1 page reloads during live update: {st1_reloads}")
            print(f"  - Student 1 WS events received: {[f.get('type') for f in st1_ws_frames]}")
            print(f"  - Student 2 (other group) WS events received: {[f.get('type') for f in st2_ws_frames]}")

            admin_ctx.close()
            st2_ctx.close()
            st1_ctx.close()
            browser.close()
    finally:
        _cleanup_e2e_users(users)


if __name__ == "__main__":
    main()
