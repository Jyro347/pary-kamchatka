# Прогресс выполнения проекта «Пары» (React + FastAPI + WebSocket)

## Этапы работы

- [x] **Этап 1.** Изучение существующего проекта и требований задания (определён Вариант А — «Пары», Next.js 16 + React 19 + SQLite `.data/pary.db`).
- [x] **Этап 2.** Аудит соответствия критериям — создан [`REQUIREMENTS_AUDIT.md`](REQUIREMENTS_AUDIT.md).
- [x] **Этап 3.** Подготовка архитектурных изменений (единая схема авторизации по `pary_session`, разделение REST/WS на FastAPI и сохранение Next.js PWA/PDF-импорта).
- [x] **Этап 4.** Реализация FastAPI backend (`backend/main.py`, `config.py`, `models/`, `routers/`, `services/`, `core/`).
- [x] **Этап 5.** Настройка CORS через `.env` и `.env.example`.
- [x] **Этап 6.** Реализация WebSocket и `ConnectionManager` (broadcast + targeted по `group_id` и `user_id`, origin-проверка, очистка соединений).
- [x] **Этап 7.** Подключение React-экранов к FastAPI (Расписание, Подробная информация о занятии, Уведомления/Настройки группы, Админ-панель).
- [x] **Этап 8.** Реализация live-обновлений без перезагрузки страницы (`lesson.*`, `schedule.*`).
- [x] **Этап 9.** Проверка авторизации и приватности (студент другой группы не получает чужие targeted-события; неавторизованный клиент отклоняется).
- [x] **Этап 10.** Проверка сохранности PWA, офлайн-режима и переподключения WebSocket.
- [x] **Этап 11.** Автоматизированное тестирование backend (`pytest` — 12/12) и frontend (`typecheck`, `next build`, Playwright).
- [x] **Этап 12.** Тестирование real-time сценария в нескольких независимых контекстах браузера через Playwright (`scripts/e2e_realtime.py`).
- [x] **Этап 13.** Исправление обнаруженных ошибок (корректная работа `PARY_LOCAL_PRODUCTION_TEST=1` при локальном `next start`, выбор видимых карточек в `SwipeDays`).
- [x] **Этап 14.** Подготовка конфигурации деплоя (`backend/Dockerfile`, `backend/.env.example`, `.env.example`).
- [x] **Этап 15.** Создание документации и скриншотов (`README.md`, `PROJECT_REPORT.md`, `docs/screenshots/`).
- [x] **Этап 16.** Итоговая проверка по критериям преподавателя — создан [`CRITERIA.md`](CRITERIA.md).

## Журнал проверок
- `backend\.venv\Scripts\python.exe -m pytest backend/tests -v`: **12 passed in 1.42s**.
- `npm.cmd run typecheck`: **passed (0 errors)**.
- `npm.cmd run build`: **passed** (Next.js 16.4.3 production build).
- `backend\.venv\Scripts\python.exe scripts/e2e_realtime.py`: **PASSED** (0 page reloads, verified targeted WS delivery and group isolation).

## Независимый аудит 30 ноября 2026 года

- База изменений: df1cdbf. Сохранён исходный production-деплой dpl_82d9hWqFVXFxZGJGLbr9R6e8ufn6.
- Рабочая ветка codex/pary-audit-light-themes. Изначальное изменение пользователя в .gitignore сохранено.
- Добавлены обычная и зеркальная светлые темы, системный режим, сохранение выбора и офлайн-палитра.
- Обновлены auth-связка Next.js и FastAPI, транспорт WebSocket-билета, переподключение, состояние транзакции Hrana и проверка готовности.
- Проверены 15 pytest, 10 Vitest и реальные сценарии Playwright. Внешний FastAPI, WSS и настоящий Turso через этот backend требуют конфигурации Render; production ещё не переключён.
- Исходные материалы из существующей папки сдачи сохранены. Новый комплект готовится отдельно.
- Production-сборка Next.js выполнена локально. Vercel Preview dpl_8PFfdMAoq2wqkX5WD31oskGwagXK достиг READY. Проверка облачного REST/WSS ожидает настройку Render.
- npm audit для production-зависимостей вернул 0 high, 0 critical, 20 moderate.
- Пять тестов парсинга настроек добавлены, Vitest ограничен src. Чистый комплект даёт 10 тестов из двух файлов. pytest принудительно использует отдельную SQLite даже при наличии TURSO_DATABASE_URL.
- Офлайн-проверка выполнена без сети на локальной production-сборке. Service Worker вернул кешированную страницу с выбранной темой.
- GitHub ветка codex/pary-audit-light-themes опубликована. Форма Render настроена на бесплатный Docker-план и ожидает ввод реквизитов Turso.
