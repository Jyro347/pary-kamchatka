import hashlib
import json
import os
import secrets
import shutil
import sqlite3
import subprocess
import time
import urllib.request
import uuid
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "СДАЧА_ФИНАЛЬНЫЙ_ПРОЕКТ_6.2"
SCREENSHOTS = OUT_DIR / "Скриншоты"
SCHEMES = OUT_DIR / "Схемы"
DB_PATH = ROOT / ".data" / "pary.db"
BASE_WEB = "http://localhost:3000"
BASE_API = "http://localhost:8000"


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _create_users() -> dict[str, str]:
    now = int(time.time() * 1000)
    expires = now + 3_600_000
    conn = sqlite3.connect(str(DB_PATH))
    conn.execute("DELETE FROM users WHERE id LIKE 'demo-%'")
    admin_id = f"demo-admin-{uuid.uuid4().hex[:6]}"
    st_id = f"demo-st-{uuid.uuid4().hex[:6]}"
    admin_tok = secrets.token_urlsafe(32)
    st_tok = secrets.token_urlsafe(32)
    conn.executemany(
        """
        INSERT INTO users (id, login, password_hash, role, group_id, created_at, updated_at, login_change_required)
        VALUES (?, ?, 'demo-hash', ?, 'g26-d', ?, ?, 0)
        """,
        [
            (admin_id, "DEMO_ADMIN", "admin", now, now),
            (st_id, "DEMO_STUDENT", "student", now, now),
        ],
    )
    conn.executemany(
        "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
        [
            (str(uuid.uuid4()), admin_id, _hash_token(admin_tok), expires, now),
            (str(uuid.uuid4()), st_id, _hash_token(st_tok), expires, now),
        ],
    )
    conn.commit()
    conn.close()
    return {"admin_id": admin_id, "st_id": st_id, "admin_tok": admin_tok, "st_tok": st_tok}


def _cleanup_users(users: dict[str, str]) -> None:
    conn = sqlite3.connect(str(DB_PATH))
    conn.execute("DELETE FROM users WHERE id IN (?, ?)", (users["admin_id"], users["st_id"]))
    conn.commit()
    conn.close()


def render_architecture_diagram(page) -> None:
    html = """<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8"/>
<style>
  body { margin: 0; padding: 32px; background: #ffffff; font-family: 'Segoe UI', Arial, sans-serif; color: #1e293b; width: 1400px; box-sizing: border-box; }
  h1 { font-size: 22px; margin: 0 0 6px; color: #0f172a; text-align: center; }
  .sub { font-size: 13px; color: #475569; text-align: center; margin-bottom: 24px; }
  .grid { display: grid; grid-template-columns: 1fr 1.15fr 1fr; gap: 22px; align-items: stretch; }
  .box { border: 2px solid #cbd5e1; border-radius: 12px; padding: 16px; background: #f8fafc; }
  .box.front { border-color: #6366f1; background: #eef2ff; }
  .box.back { border-color: #059669; background: #ecfdf5; }
  .box.data { border-color: #d97706; background: #fffbeb; }
  .title { font-weight: 700; font-size: 15px; margin-bottom: 10px; display: flex; justify-content: space-between; }
  .tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: rgba(15,23,42,0.08); }
  .item { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; font-size: 12.5px; }
  .item b { display: block; color: #0f172a; margin-bottom: 2px; }
  .flow { margin-top: 24px; border: 2px solid #0284c7; border-radius: 12px; padding: 16px; background: #f0f9ff; }
  .flow-title { font-weight: 700; font-size: 15px; color: #0369a1; margin-bottom: 12px; }
  .steps { display: grid; grid-template-columns: repeat(7, 1fr); gap: 8px; }
  .step { background: #ffffff; border: 1px solid #7dd3fc; border-radius: 8px; padding: 10px 8px; font-size: 11.5px; text-align: center; position: relative; }
  .step .num { display: inline-block; width: 22px; height: 22px; line-height: 22px; border-radius: 50%; background: #0284c7; color: #fff; font-weight: 700; margin-bottom: 6px; }
  .arrows { text-align: center; font-size: 12px; color: #334155; margin: 14px 0 0; font-weight: 600; }
</style>
</head>
<body>
  <h1>Архитектура real-time приложения «Пары» (React + FastAPI + WebSocket)</h1>
  <div class="sub">Фактическая схема взаимодействия компонентов, авторизации, PWA-хранилища и доставки обновлений</div>
  <div class="grid">
    <div class="box front">
      <div class="title"><span>Frontend (React 19 + Next.js 16)</span><span class="tag">:3000</span></div>
      <div class="item"><b>Экраны приложения</b>ScheduleView, LessonDetail, HistoryPanel, ProfileView, AdminView</div>
      <div class="item"><b>API-клиент (src/lib/api/client.ts)</b>REST-запросы с credentials: 'include' к /api/v1/* (FastAPI) и /api/auth/* (Next.js)</div>
      <div class="item"><b>WebSocket Hook (useRealtime)</b>Единое соединение /ws на вкладку, ping/pong, экспоненциальный reconnect</div>
      <div class="item"><b>PWA и Офлайн-режим</b>Service Worker (public/sw.js), manifest, кеш расписания в localStorage</div>
    </div>
    <div class="box back">
      <div class="title"><span>Backend (FastAPI + Uvicorn)</span><span class="tag">:8000</span></div>
      <div class="item"><b>REST API Routers (/api/v1/*)</b>health, groups, schedule, lessons, notifications, admin, CORS (.env)</div>
      <div class="item"><b>WebSocket Endpoint (/ws)</b>Проверка Origin и cookie pary_session до accept(), heartbeat</div>
      <div class="item"><b>ConnectionManager</b>Учёт сокетов (_connections, _by_group, _by_user), broadcast и targeted-рассылка</div>
      <div class="item"><b>Services &amp; Security</b>schedule_service (UTC+12, diff, версионирование), SHA-256 проверка сессий</div>
    </div>
    <div class="box data">
      <div class="title"><span>Данные и Auth-слой</span><span class="tag">SQLite / Next.js</span></div>
      <div class="item"><b>SQLite (.data/pary.db)</b>Таблицы: groups, users, sessions, schedule_weeks, lessons, schedule_changes, lesson_notes, attendance</div>
      <div class="item"><b>Авторизация (Next.js /api/auth/*)</b>Регистрация, вход, scrypt-хеши, HttpOnly cookie pary_session</div>
      <div class="item"><b>Импорт PDF (Next.js)</b>Парсинг расписания (unpdf) и мост POST /api/v1/internal/events → FastAPI WS</div>
    </div>
  </div>
  <div class="arrows">HTTP REST (JSON, CORS + Cookie) &nbsp;⇄&nbsp; WebSocket (ws:// / wss://, JSON-события) &nbsp;⇄&nbsp; SQLite Транзакции</div>
  <div class="flow">
    <div class="flow-title">Сценарий real-time обновления расписания (без перезагрузки страницы)</div>
    <div class="steps">
      <div class="step"><div class="num">1</div><b>Действие админа</b>Отмена или изменение пары в /admin</div>
      <div class="step"><div class="num">2</div><b>REST-запрос</b>PATCH /api/v1/admin/schedule в FastAPI</div>
      <div class="step"><div class="num">3</div><b>Валидация</b>Проверка роли admin, версии (409) и диффа</div>
      <div class="step"><div class="num">4</div><b>Сохранение в БД</b>Запись в lessons и schedule_changes</div>
      <div class="step"><div class="num">5</div><b>WS-рассылка</b>ConnectionManager.send_to_group(group_id)</div>
      <div class="step"><div class="num">6</div><b>Приём клиентом</b>useRealtime получает событие lesson.cancelled</div>
      <div class="step"><div class="num">7</div><b>Обновление UI</b>Обновление React-состояния и localStorage без reload</div>
    </div>
  </div>
</body>
</html>"""
    page.set_viewport_size({"width": 1400, "height": 780})
    page.set_content(html)
    page.wait_for_timeout(200)
    page.screenshot(path=str(SCHEMES / "Архитектура_проекта.png"), full_page=True)


def render_info_card(page, title: str, subtitle: str, blocks: list[tuple[str, str]], out_path: Path) -> None:
    sections = "".join(
        f"<div class='card'><h3>{h}</h3><pre>{body}</pre></div>" for h, body in blocks
    )
    html = f"""<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"/>
<style>
  body {{ margin:0; padding:28px; background:#0f172a; color:#e2e8f0; font-family:'Segoe UI',Arial,sans-serif; width:1280px; box-sizing:border-box; }}
  h1 {{ margin:0 0 4px; font-size:20px; color:#f8fafc; }}
  p {{ margin:0 0 18px; font-size:13px; color:#94a3b8; }}
  .card {{ background:#1e293b; border:1px solid #334155; border-radius:10px; padding:14px 16px; margin-bottom:14px; }}
  .card h3 {{ margin:0 0 8px; font-size:14px; color:#38bdf8; }}
  pre {{ margin:0; font-family:'Consolas','Courier New',monospace; font-size:12.5px; line-height:1.45; white-space:pre-wrap; color:#e2e8f0; }}
</style></head>
<body><h1>{title}</h1><p>{subtitle}</p>{sections}</body></html>"""
    page.set_viewport_size({"width": 1280, "height": 800})
    page.set_content(html)
    page.wait_for_timeout(150)
    page.screenshot(path=str(out_path), full_page=True)


def main() -> None:
    SCREENSHOTS.mkdir(parents=True, exist_ok=True)
    SCHEMES.mkdir(parents=True, exist_ok=True)
    users = _create_users()
    tmp_video_dir = ROOT / ".tmp_video"
    if tmp_video_dir.exists():
        shutil.rmtree(tmp_video_dir, ignore_errors=True)
    tmp_video_dir.mkdir(parents=True, exist_ok=True)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # Architecture diagram
            diag_ctx = browser.new_context()
            diag_page = diag_ctx.new_page()
            render_architecture_diagram(diag_page)

            # 05 Swagger UI
            diag_page.set_viewport_size({"width": 1440, "height": 900})
            diag_page.goto(f"{BASE_API}/docs", wait_until="networkidle")
            diag_page.wait_for_selector(".swagger-ui .opblock", timeout=15000)
            diag_page.screenshot(path=str(SCREENSHOTS / "05_Swagger_FastAPI.png"))

            # 06 Backend structure + /health
            health_json = urllib.request.urlopen(f"{BASE_API}/health").read().decode("utf-8")
            tree_text = "\n".join(
                sorted(
                    str(path.relative_to(ROOT / "backend"))
                    for path in (ROOT / "backend").rglob("*.py")
                    if ".venv" not in path.parts and "__pycache__" not in path.parts
                )
            )
            render_info_card(
                diag_page,
                "Структура FastAPI backend и проверка /health",
                "Фактические файлы backend/ и ответ http://localhost:8000/health",
                [
                    ("Файлы backend/", tree_text),
                    ("GET /health (200 OK)", json.dumps(json.loads(health_json), ensure_ascii=False, indent=2)),
                ],
                SCREENSHOTS / "06_Структура_backend.png",
            )
            diag_ctx.close()

            # Student context WITH video recording for Демонстрация_проекта.mp4
            st_ctx = browser.new_context(
                viewport={"width": 1280, "height": 800},
                record_video_dir=str(tmp_video_dir),
                record_video_size={"width": 1280, "height": 800},
            )
            st_ctx.add_cookies(
                [{"name": "pary_session", "value": users["st_tok"], "domain": "localhost", "path": "/", "httpOnly": True, "sameSite": "Lax"}]
            )
            st_page = st_ctx.new_page()
            ws_frames: list[dict] = []
            st_page.on(
                "websocket",
                lambda ws: ws.on(
                    "framereceived",
                    lambda payload: ws_frames.append(json.loads(payload))
                    if str(payload).startswith("{")
                    else None,
                ),
            )

            st_page.goto(BASE_WEB, wait_until="networkidle")
            st_page.wait_for_selector("section.schedule-view[data-realtime='connected']", timeout=15000)
            if st_page.locator(".dialog-backdrop").count() > 0:
                st_page.keyboard.press("Escape")
                st_page.wait_for_timeout(400)
            st_page.locator("button:has-text('23'):visible").first.click()
            st_page.wait_for_timeout(3000)

            # 01 Главная страница + 08 Realtime до изменения
            st_page.screenshot(path=str(SCREENSHOTS / "01_Главная_страница.png"))
            st_page.screenshot(path=str(SCREENSHOTS / "08_Realtime_до_изменения.png"))

            # Browse Tuesday & Week view on video
            st_page.locator("button:has-text('24'):visible").first.click()
            st_page.wait_for_timeout(3000)
            st_page.locator("button:has-text('Неделя'):visible").first.click()
            st_page.wait_for_timeout(4000)
            st_page.locator("button:has-text('День'):visible").first.click()
            st_page.wait_for_timeout(2000)
            st_page.locator("button:has-text('23'):visible").first.click()
            st_page.wait_for_timeout(2500)

            # 02 Второй экран (Карточка занятия) + личная заметка
            st_page.locator("[data-lesson-id]:not([inert] [data-lesson-id]):visible").first.click()
            st_page.wait_for_selector(".lesson-detail", timeout=10000)
            st_page.wait_for_timeout(3500)
            st_page.screenshot(path=str(SCREENSHOTS / "02_Второй_экран.png"))
            st_page.locator("#lesson-note").fill("Подготовить конспект по теме")
            st_page.wait_for_timeout(2500)
            st_page.keyboard.press("Escape")
            st_page.wait_for_timeout(2000)

            # 03 Третий экран (История изменений)
            st_page.locator("button:has-text('Изменения'):visible, button[aria-label='История изменений']:visible").first.click()
            st_page.wait_for_timeout(4000)
            st_page.screenshot(path=str(SCREENSHOTS / "03_Третий_экран.png"))
            st_page.keyboard.press("Escape")
            st_page.wait_for_timeout(2000)

            # Attendance & Profile tabs
            st_page.locator("button:has-text('Посещаемость'):visible").first.click()
            st_page.wait_for_timeout(3500)
            st_page.locator("button:has-text('Профиль'):visible").first.click()
            st_page.wait_for_timeout(3500)
            st_page.locator("button:has-text('Расписание'):visible").first.click()
            st_page.wait_for_timeout(3000)

            # Admin cancels first scheduled lesson in g26-d
            req = urllib.request.Request(
                f"{BASE_API}/api/v1/admin/schedule?groupId=g26-d&weekStart=2026-11-23",
                headers={"Authorization": f"Bearer {users['admin_tok']}"},
            )
            with urllib.request.urlopen(req) as resp:
                admin_sched = json.loads(resp.read().decode("utf-8"))
            lessons = admin_sched["lessons"]
            idx = next(i for i, l in enumerate(lessons) if l["status"] == "scheduled")
            orig_status = lessons[idx]["status"]
            lessons[idx]["status"] = "cancelled"

            patch_req = urllib.request.Request(
                f"{BASE_API}/api/v1/admin/schedule",
                data=json.dumps(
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
                ).encode("utf-8"),
                method="PATCH",
                headers={"Authorization": f"Bearer {users['admin_tok']}", "Content-Type": "application/json"},
            )
            with urllib.request.urlopen(patch_req) as resp:
                updated_sched = json.loads(resp.read().decode("utf-8"))

            # Wait for live update in Student tab (recorded on video!)
            st_page.locator(".badge-cancelled:visible").first.wait_for(state="visible", timeout=8000)
            st_page.wait_for_timeout(7000)
            st_page.screenshot(path=str(SCREENSHOTS / "09_Realtime_после_изменения.png"))

            # Restore lesson
            lessons[idx]["status"] = orig_status
            restore_req = urllib.request.Request(
                f"{BASE_API}/api/v1/admin/schedule",
                data=json.dumps(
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
                ).encode("utf-8"),
                method="PATCH",
                headers={"Authorization": f"Bearer {users['admin_tok']}", "Content-Type": "application/json"},
            )
            with urllib.request.urlopen(restore_req):
                pass
            st_page.wait_for_timeout(6000)

            video_path = st_page.video.path()
            st_ctx.close()

            # 04 Дополнительный функционал (Админ-панель)
            adm_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            adm_ctx.add_cookies(
                [{"name": "pary_session", "value": users["admin_tok"], "domain": "localhost", "path": "/", "httpOnly": True, "sameSite": "Lax"}]
            )
            adm_page = adm_ctx.new_page()
            adm_page.goto(f"{BASE_WEB}/admin", wait_until="networkidle")
            adm_page.wait_for_timeout(800)
            adm_page.screenshot(path=str(SCREENSHOTS / "04_Дополнительный_функционал.png"))

            # 07 WebSocket события
            render_info_card(
                adm_page,
                "Мониторинг WebSocket (/ws) и доставленных событий",
                "Реальные JSON-фреймы, полученные клиентом студента от FastAPI ConnectionManager",
                [
                    ("WebSocket Endpoint", "ws://localhost:8000/ws (Origin: http://localhost:3000, Auth: pary_session)"),
                    ("Полученные WS-фреймы", json.dumps(ws_frames, ensure_ascii=False, indent=2)),
                ],
                SCREENSHOTS / "07_WebSocket_или_SSE.png",
            )

            # 10 Результаты тестирования (запуск реальных команд)
            pytest_out = subprocess.run(
                [str(ROOT / "backend" / ".venv" / "Scripts" / "python.exe"), "-m", "pytest", "backend/tests", "-v"],
                cwd=str(ROOT), capture_output=True, text=True, check=False
            ).stdout
            vitest_out = subprocess.run(
                ["npm.cmd", "run", "test"],
                cwd=str(ROOT),
                env={**os.environ, "NO_COLOR": "1", "FORCE_COLOR": "0"},
                capture_output=True,
                text=True,
                check=False,
            ).stdout
            render_info_card(
                adm_page,
                "Результаты автоматизированного тестирования",
                "Фактический вывод pytest (FastAPI + WebSocket) и Vitest (доменная логика)",
                [
                    ("Backend: pytest backend/tests -v", pytest_out.strip()),
                    ("Frontend: vitest run", vitest_out.strip()),
                ],
                SCREENSHOTS / "10_Результаты_тестирования.png",
            )
            adm_ctx.close()
            browser.close()

        # Convert .webm to Демонстрация_проекта.mp4
        mp4_out = OUT_DIR / "Демонстрация_проекта.mp4"
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(video_path), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(mp4_out)],
            check=True,
            capture_output=True,
        )
        print("All screenshots, diagram, and MP4 demo generated successfully!")
    finally:
        _cleanup_users(users)
        shutil.rmtree(tmp_video_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
