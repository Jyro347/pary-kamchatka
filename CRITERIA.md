# Итоговый критериальный лист оценки проекта «Пары»

## Сводная таблица (36 технических баллов + 4 балла защиты)

| № | Критерий | Макс. балл | Предварительная оценка | Статус |
|---|---|---|---|---|
| 1 | Backend: структура и работоспособность (FastAPI) | 10 | 10 / 10 | Выполнено |
| 2 | Backend: real-time технология (WebSocket + ConnectionManager) | 10 | 10 / 10 | Выполнено |
| 3 | Frontend: подключение к backend (React -> FastAPI) | 10 | 10 / 10 | Выполнено |
| 4 | Frontend: real-time функциональность (live-обновление без reload) | 6 | 6 / 6 | Выполнено |
| — | **Итого технических баллов** | **36** | **36 / 36** | — |
| 5 | Защита проекта (документация, отчёт, скриншоты, инструкции) | 4 | Определяется преподавателем | Подготовлено |
| — | **Максимум по листу** | **40** | *Итоговый балл выставляет преподаватель* | — |

---

## Детализация по критериям

### Критерий №1 — Backend: структура и работоспособность (10 баллов)
- **Реализованные возможности:** выделенный backend на FastAPI с модульной структурой (`main.py`, `config.py`, `models/`, `routers/`, `services/`, `core/`, `tests/`), настройка CORS через `.env` (`CORS_ORIGINS`), валидация Pydantic v2, унифицированные HTTP-ошибки, Swagger UI (`/docs`), `/health`, проверка сессий и ролей.
- **Файлы:** [`backend/main.py`](backend/main.py), [`backend/config.py`](backend/config.py), [`backend/models/schemas.py`](backend/models/schemas.py), [`backend/routers/health.py`](backend/routers/health.py), [`backend/routers/schedule.py`](backend/routers/schedule.py), [`backend/routers/admin.py`](backend/routers/admin.py), [`backend/core/security.py`](backend/core/security.py).
- **Ручная проверка:** запуск `uvicorn backend.main:app --port 8000`, открытие `http://localhost:8000/health` и `http://localhost:8000/docs`.
- **Автоматизированная проверка:** весь набор `pytest backend/tests` проходит 15 тестов, включая SQLite, авторизацию и работу с ответами Turso Hrana.
- **Развёртывание:** Next.js и FastAPI используют одну SQLite локально. В production FastAPI на Render использует существующую Turso через Hrana HTTP v2. Готовность базы видна в `/health`.
- **Обоснованная оценка:** 10/10 — все структурные, функциональные и конфигурационные требования выполнены.

### Критерий №2 — Backend: real-time технология (10 баллов)
- **Реализованные возможности:** полноценный WebSocket endpoint `/ws` с проверкой `Origin` и токена/cookie, класс `ConnectionManager` с поддержкой `connect`, `disconnect`, `broadcast`, `send_to_group`, `send_to_user`, `update_user_group`, удалением мёртвых сокетов и `ping/pong` heartbeat.
- **Файлы:** [`backend/core/websocket_manager.py`](backend/core/websocket_manager.py), [`backend/routers/ws.py`](backend/routers/ws.py), [`backend/routers/admin.py`](backend/routers/admin.py).
- **Ручная проверка:** подключение из браузера к `ws://localhost:8000/ws`, отслеживание WS-фреймов в DevTools -> Network -> WS при сохранении расписания в `/admin`.
- **Автоматизированная проверка:** `pytest backend/tests/test_websocket.py` — 3/3 теста пройдено (отклонение неавторизованных и чужих Origin, targeted-доставка группе, изоляция от другой группы, очистка при отключении).
- **Ограничения:** in-memory реестр сокетов рассчитан на 1 процесс Uvicorn (`--workers 1`).
- **Обоснованная оценка:** 10/10 — стабильный WebSocket, `ConnectionManager` с targeted/broadcast и проверкой безопасности.

### Критерий №3 — Frontend: подключение к backend (10 баллов)
- **Реализованные возможности:** централизованный типизированный клиент `api` с поддержкой `NEXT_PUBLIC_API_URL` / `VITE_API_URL`, обработкой ошибок и офлайн-состояния; к FastAPI подключены 4 реальных экрана: Расписание, Карточка занятия, История изменений/Профиль и Админ-панель.
- **Файлы:** [`src/lib/api/client.ts`](src/lib/api/client.ts), [`src/components/schedule/schedule-view.tsx`](src/components/schedule/schedule-view.tsx), [`src/components/lessons/lesson-detail.tsx`](src/components/lessons/lesson-detail.tsx), [`src/components/changes/history.tsx`](src/components/changes/history.tsx), [`src/components/profile/profile-view.tsx`](src/components/profile/profile-view.tsx), [`src/components/admin/admin-view.tsx`](src/components/admin/admin-view.tsx).
- **Ручная проверка:** навигация по экранам приложения с открытой вкладкой Network в DevTools (запросы идут на `http://localhost:8000/api/v1/*`).
- **Автоматизированная проверка:** `tsc --noEmit` (0 ошибок), `next build` (успешно), Playwright E2E подтвердил 5 уникальных FastAPI-эндпоинтов со статусом 200.
- **Ограничения:** авторизация (`/api/auth/*`) и импорт PDF (`/api/admin/drafts/*`) оставлены на стороне Next.js для полной совместимости с существующими воркфлоу и без ломки существующих сессий.
- **Обоснованная оценка:** 10/10 — подключены все основные экраны и сценарии.

### Критерий №4 — Frontend: real-time функциональность (6 баллов)
- **Реализованные возможности:** singleton WebSocket-клиент и React-хук `useRealtime` с экспоненциальным переподключением, защитой от дублирования, мгновенным обновлением состояния React и офлайн-кеша без перезагрузки страницы.
- **Файлы:** [`src/lib/ws/realtime.ts`](src/lib/ws/realtime.ts), [`src/components/schedule/schedule-view.tsx`](src/components/schedule/schedule-view.tsx), [`src/components/changes/history.tsx`](src/components/changes/history.tsx).
- **Ручная проверка:** открыть расписание студента и `/admin` в двух вкладках, отменить пару в `/admin` и убедиться в мгновенном появлении бейджа `ОТМЕНЕНО` у студента без перезагрузки.
- **Автоматизированная проверка:** [`scripts/e2e_realtime.py`](scripts/e2e_realtime.py) (Playwright, 3 контекста) — `0` перезагрузок страницы, подтверждены WS-фреймы и обновление DOM.
- **Ограничения:** для live-обновлений требуется активное интернет-соединение; в офлайне работает кеш.
- **Обоснованная оценка:** 6/6 — подтверждено реальным многовкладочным E2E-тестом.

### Критерий №5 — Защита проекта (4 балла)
- **Визуальная проверка:** Playwright открывает расписание, посещаемость, профиль, настройки и административную панель на восьми разрешениях. Проверяются вычисленные цвета, контраст и геометрия карточек.
- **Подготовленные материалы:** [`README.md`](README.md), [`PROJECT_REPORT.md`](PROJECT_REPORT.md), [`REQUIREMENTS_AUDIT.md`](REQUIREMENTS_AUDIT.md), [`PROGRESS.md`](PROGRESS.md), [`CRITERIA.md`](CRITERIA.md), реальные скриншоты в [`docs/screenshots/`](docs/screenshots/).
- **Примечание:** письменная документация и демонстрационные материалы не гарантируют автоматическое получение 4 баллов; итоговую оценку выставляет преподаватель.
