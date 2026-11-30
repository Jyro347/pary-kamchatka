# Пары — real-time PWA-приложение расписания IT-колледжа

**«Пары»** — веб-приложение (PWA) для студентов и администраторов IT-колледжа с фиксированным часовым поясом Камчатки (`Etc/GMT-12`, UTC+12). Проект объединяет существующий интерфейс на **React 19 / Next.js 16** и выделенный **FastAPI + WebSocket** backend для мгновенной доставки изменений расписания без перезагрузки страницы.

## Основной функционал
- Просмотр расписания по дням и неделям с учётом верхней/нижней недели и звонков СПО.
- Мгновенное обновление расписания в реальном времени через WebSocket при правках администратора (добавление, отмена, восстановление, перенос, изменение времени, аудитории, преподавателя, формата «Очно / Дистант»).
- Подробная карточка занятия: личные заметки (до 2000 символов) и отметка посещаемости («Был», «Не был», «Отменили»).
- История изменений расписания и индикатор непрочитанных уведомлений.
- Профиль студента: смена учебной группы, настройки уведомлений, тема оформления, кот-помощник.
- Панель администратора (`/admin`): просмотр недель по всем группам, ручное редактирование расписания с оптимистической блокировкой версий, импорт PDF и отзыв недель.
- PWA и офлайн-режим: установка на устройство, Service Worker (`public/sw.js`), локальный кеш расписания (`localStorage`) и автоматическое переподключение WebSocket при восстановлении сети.

## Используемые технологии
- **Backend:** Python 3.11, FastAPI `0.165.0`, Uvicorn `0.54.0`, Pydantic `2.14.4`, Pydantic Settings `2.16.3`, WebSockets `17.4`, SQLite (`.data/pary.db`).
- **Frontend:** Next.js `16.4.6`, React `19.3.0`, TypeScript `6.0.3`, Tailwind CSS v4, `lucide-react`, WebSocket API.
- **PWA и БД:** Drizzle ORM + `@libsql/client`, `web-push`, `unpdf`, `workflow`.
- **Тестирование:** `pytest`, `httpx`, `playwright`, `tsc --noEmit`, `next build`.

## Структура проекта
```text
pary-kamchatka/
├── backend/
│   ├── main.py                  # Точка входа FastAPI, CORS, обработчики ошибок, роутеры
│   ├── config.py                # Настройки через Pydantic Settings (.env)
│   ├── requirements.txt         # Зависимости Python
│   ├── .env.example             # Пример переменных окружения backend
│   ├── Dockerfile               # Контейнер для деплоя FastAPI (1 worker для WS)
│   ├── core/
│   │   ├── database.py          # Подключение к SQLite (.data/pary.db)
│   │   ├── logging_config.py    # Структурированное логирование
│   │   ├── security.py          # Проверка cookie pary_session / Bearer, прав admin, WS Origin
│   │   └── websocket_manager.py # ConnectionManager (broadcast + targeted group/user)
│   ├── models/
│   │   └── schemas.py           # Pydantic-схемы запросов, ответов и WS-событий
│   ├── routers/
│   │   ├── health.py            # GET /health
│   │   ├── groups.py            # GET /api/v1/groups, PATCH /api/v1/profile
│   │   ├── schedule.py          # Расписание, overview, карточка пары, заметки, посещаемость
│   │   ├── notifications.py     # История изменений, отметка прочтения, статус уведомлений
│   │   ├── admin.py             # Админ-эндпоинты и внутренний мост событий
│   │   └── ws.py                # WebSocket /ws
│   ├── services/
│   │   ├── schedule_service.py  # Логика расписания, UTC+12 слоты, diff, транзакции
│   │   └── notification_service.py # Логика изменений, прочтения и настроек
│   └── tests/
│       ├── conftest.py          # Изолированная тестовая SQLite БД
│       ├── test_api.py          # Тесты REST API, CORS, валидации и прав доступа
│       └── test_websocket.py    # Тесты WebSocket, ConnectionManager и приватности групп
├── src/
│   ├── lib/api/client.ts        # Централизованный API-клиент (FastAPI /api/v1/* + Next.js /api/*)
│   ├── lib/ws/realtime.ts       # Singleton WebSocket-клиент и React hook useRealtime
│   └── components/              # Экраны ScheduleView, LessonDetail, HistoryPanel, ProfileView, AdminView
├── scripts/
│   └── e2e_realtime.py          # Сквозной Playwright-тест в нескольких вкладках
├── docs/screenshots/            # Скриншоты работы приложения, Swagger UI и live-обновлений
├── .env.example                 # Пример переменных окружения frontend
├── REQUIREMENTS_AUDIT.md        # Таблица аудита соответствия критериям
├── PROJECT_REPORT.md            # Подробный технический отчёт
├── CRITERIA.md                  # Итоговый критериальный лист
└── PROGRESS.md                  # Журнал этапов разработки
```

## Архитектура backend и frontend
- **Единая авторизация и БД:** Next.js отвечает за регистрацию/вход (`/api/auth/*`) и записывает `HttpOnly` cookie `pary_session` (SHA-256 хеш токена хранится в таблице `sessions` в `.data/pary.db`). FastAPI проверяет тот же cookie `pary_session` (или заголовок `Authorization: Bearer`) по таблицам `sessions` и `users`.
- **Разделение REST/WS и SSR:**
  - **FastAPI (`http://localhost:8000`)** обслуживает `/health`, `/docs`, `/api/v1/*` и WebSocket `/ws`.
  - **Next.js (`http://localhost:3000`)** обслуживает React-интерфейс, PWA-манифест, Service Worker, аутентификацию и импорт PDF.

## Принцип работы WebSocket и ConnectionManager
1. Клиент подключается к `ws://localhost:8000/ws`.
2. `ws.py` проверяет заголовок `Origin` по списку `CORS_ORIGINS` и аутентифицирует пользователя по `pary_session` cookie (или `?token=`). Неавторизованные или сторонние запросы отклоняются кодами `4401` / `4403`.
3. `ConnectionManager` (`backend/core/websocket_manager.py`) индексирует активные сокеты в `_connections`, `_by_user` и `_by_group`.
4. При сохранении изменений администратором (`PATCH /api/v1/admin/schedule`) транзакция записывает новые версии в БД, формирует дифф и отправляет:
   - **Targeted** (`send_to_group`): события `lesson.added`, `lesson.cancelled`, `lesson.restored`, `lesson.moved`, `lesson.time_changed`, `lesson.room_changed`, `lesson.teacher_changed`, `lesson.delivery_changed`, `schedule.updated` — только студентам изменённой группы.
   - **Targeted** (`send_to_user`): событие `profile.updated` при изменении настроек конкретного пользователя.
   - **Broadcast** (`broadcast`): общее неперсонализированное уведомление `schedule.broadcast_notice`.
5. На frontend хук `useRealtime` (`src/lib/ws/realtime.ts`) поддерживает единое соединение на вкладку, heartbeat `ping/pong` каждые 25 сек и экспоненциальную задержку переподключения (1–30 сек).

## Настройка CORS через `.env`
В `backend/.env` задаётся переменная `CORS_ORIGINS` (через запятую):
```env
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173
```
В `backend/main.py` настроено `CORSMiddleware` с `allow_credentials=True` и явным списком origins (wildcard `*` запрещён). Для WebSocket дополнительно выполняется проверка `Origin` в `is_ws_origin_allowed()`.

## Используемые endpoints FastAPI
- `GET /health` — состояние сервиса, БД и статистика WebSocket.
- `GET /api/v1/groups` — список учебных групп.
- `GET /api/v1/schedule?week=YYYY-MM-DD` — расписание группы на неделю.
- `GET /api/v1/schedule/overview` — ближайшие пары и статус публикации.
- `GET /api/v1/lessons/{lesson_id}` — подробная информация о занятии.
- `PATCH /api/v1/lessons/{lesson_id}/note` — сохранение личной заметки.
- `PATCH /api/v1/lessons/{lesson_id}/attendance` — сохранение отметки посещаемости.
- `GET /api/v1/changes`, `POST /api/v1/changes/read` — история изменений и отметка прочтения.
- `GET /api/v1/notifications` — настройки и последние уведомления.
- `PATCH /api/v1/profile` — смена учебной группы и настроек уведомлений.
- `GET /api/v1/admin/weeks`, `GET /api/v1/admin/schedule`, `PATCH /api/v1/admin/schedule` — управление расписанием администратором.
- `WS /ws` — канал real-time обновлений.

## Подключённые React-экраны
1. **Расписание** ([`src/components/schedule/schedule-view.tsx`](src/components/schedule/schedule-view.tsx)) — загрузка недели и overview из FastAPI, мгновенное обновление по WS без перезагрузки страницы.
2. **Подробная информация о занятии** ([`src/components/lessons/lesson-detail.tsx`](src/components/lessons/lesson-detail.tsx)) — загрузка карточки из FastAPI, сохранение заметок и посещаемости.
3. **Уведомления и история изменений / Профиль** ([`src/components/changes/history.tsx`](src/components/changes/history.tsx), [`src/components/profile/profile-view.tsx`](src/components/profile/profile-view.tsx)) — чтение истории изменений, отметка прочтения, смена учебной группы и настроек уведомлений через FastAPI.
4. **Административная панель** ([`src/components/admin/admin-view.tsx`](src/components/admin/admin-view.tsx)) — просмотр и сохранение изменений расписания через FastAPI.

## Установка и запуск

### 1. Настройка базы данных и переменных окружения
1. Скопируйте `.env.example` в `.env.local` (в корне) и `backend/.env.example` в `backend/.env`.
2. Установите уникальные случайные секреты `INTERNAL_EVENT_SECRET` и `REALTIME_TOKEN_SECRET` (минимум 24 символа — в production стандартные значения запрещены).
3. В чистой копии проекта (без готовой `.data/pary.db`) выполните миграции и заполнение базы:
```powershell
npm install
npm run db:migrate
npm run db:seed
```
4. (Опционально) создайте учётную запись администратора:
```powershell
npm run admin:create
```
*(Для подключения к удалённой Turso вместо локального SQLite задайте `TURSO_DATABASE_URL=libsql://...` и `TURSO_AUTH_TOKEN=...` — и Next.js, и FastAPI через Hrana HTTP v2 будут работать с одной базой данных).*

### 2. Запуск Backend (FastAPI)
```powershell
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
backend\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```
Swagger UI будет доступен по адресу: `http://localhost:8000/docs`.

### 3. Запуск Frontend (Next.js)
```powershell
npm install
npm run build
$env:PARY_LOCAL_PRODUCTION_TEST='1'; $env:DATABASE_URL='file:.data/pary.db'; npm run start
```
(Или `npm run dev` для режима разработки). Приложение откроется на `http://localhost:3000`.

## Инструкция проверки real-time функциональности
1. Откройте `http://localhost:3000` в первом браузерном контексте (обычное окно) и войдите как студент группы (например, `26 Д`).
2. Откройте `http://localhost:3000/admin` в **независимом браузерном контексте** (окно Инкогнито / Приватный режим или другой браузер) под учётной записью администратора, чтобы cookie-сессии `pary_session` студента и администратора не перезаписывали друг друга.
3. В админке выберите группу студента и отмените любую пару (или измените аудиторию/формат).
4. Нажмите «Сохранить» — в первом окне статус пары мгновенно изменится (появится бейдж `ОТМЕНЕНО` и строка статуса `«...» — занятие отменено`) без перезагрузки страницы.

## Инструкция деплоя
Приложение доступно на [Vercel](https://pary-kamchatka.vercel.app), а документация действующего FastAPI открывается на [Render](https://pary-fastapi-backend.onrender.com/docs). Оба сервиса используют существующую Turso. Для Preview используется отдельная база с демонстрационным расписанием.

- **Frontend (Vercel):** задайте `NEXT_PUBLIC_API_URL=https://<api-domain>` и `NEXT_PUBLIC_WS_URL=wss://<api-domain>`, а также `TURSO_DATABASE_URL` и `TURSO_AUTH_TOKEN`.
- **Backend (Railway / Render / VPS):** используйте [`backend/Dockerfile`](backend/Dockerfile), запуск `uvicorn backend.main:app --host 0.0.0.0 --port 8000 --workers 1`, задайте `CORS_ORIGINS=https://<frontend-domain>` и `APP_ENV=production`.

## Результаты тестирования
- `backend\.venv\Scripts\python.exe -m pytest backend/tests -v`: **15 passed** (REST API, CORS, роли, оптимистическая блокировка, Turso Hrana v2, запрет небезопасных секретов, WS-авторизация и одноразовые тикеты, Origin-фильтр, targeted/broadcast доставка, изоляция групп).
- `npm.cmd run typecheck` (`tsc --noEmit`): **успешно (0 ошибок)**.
- `npm.cmd run build` проверяет production-сборку Next.js 16.4.6.
- `backend\.venv\Scripts\python.exe scripts/e2e_realtime.py` (Playwright, 3 контекста): **PASSED** — подтверждено обновление UI студента через WebSocket при отмене пары без перезагрузки (`0 reloads`) и отсутствие утечки targeted-событий в другую группу.

## Известные ограничения
`ConnectionManager` хранит соединения в памяти одного процесса Uvicorn (`--workers 1`). Для многопроцессного масштабирования потребуется общий канал доставки событий.

## Оформление и проверка

В «Профиль → Внешний вид» можно независимо выбрать обычный или зеркальный стиль, светлую, тёмную или системную тему и форму углов. Системный режим следит за выбором ОС, а офлайн-страница использует последнее оформление браузера.

Цвета светлых тем определены в `src/app/light-theme.css`. Компоненты используют семантические переменные фона, текста, действий и статусов. Профиль использует две независимые колонки на компьютере и последовательный поток на узких экранах. Визуальный сценарий проверяет пять экранов в четырёх темах на восьми разрешениях и сохраняет скриншоты и измерения.

Для локальной проверки используется Node.js 22 или новее и Python 3.11. Существующая SQLite и облачная Turso используют одну схему миграций. При работе FastAPI в облаке задайте адреса HTTPS/WSS и два одинаковых серверных секрета на Render и Vercel. Укажите точные разрешённые Origin для Production и Preview. ConnectionManager использует память одного Uvicorn worker. Для нескольких экземпляров потребуется общая доставка событий.

Запускайте Python-проверки из корня командой `backend\.venv\Scripts\python.exe -m pytest`. Для проверок React используйте `npm test`, `npm run lint`, `npm run typecheck` и `npm run build`. Playwright-сценарии `scripts/e2e_realtime.py` и `scripts/e2e_appearance.py` ожидают отдельную SQLite `.data/pary-audit-test.db` и тестовые серверы по адресам localhost:3130 и localhost:8130. Для тестовой SQLite выполните миграции и `npm run db:seed -- --date 2026-11-23`, указывая этот файл в настройках обоих серверов. Установите `playwright==1.65.2` в тестовое окружение, затем выполните `python -m playwright install chromium`. Можно указать путь явным образом через `PARY_E2E_CHROMIUM`.
