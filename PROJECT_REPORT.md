# Отчёт о реализации проекта «Пары» (React + FastAPI + WebSocket)

## 1. Цель проекта
Адаптировать существующее PWA-приложение расписания колледжа **«Пары»** под требования задания «Тема 6.2. Финальный проект: real-time приложение на React + FastAPI», сохранив исходный дизайн, типографику, анимации, авторизацию, базу данных, PWA-функциональность и офлайн-режим, и добавить полноценный FastAPI backend с real-time доставкой событий через WebSocket.

## 2. Реализованный функционал
- **FastAPI REST API (`/api/v1/*`)**: получение групп, расписания на неделю, ближайших пар (`overview`), карточки занятия, сохранение заметок и посещаемости, история изменений, отметка прочтения, профиль/настройки уведомлений, админ-панель расписания.
- **Real-time WebSocket (`/ws`)**: мгновенное уведомление студентов об отмене, восстановлении, добавлении, переносе, изменении времени, аудитории, преподавателя и формата занятия без перезагрузки страницы.
- **PWA и офлайн-кеш**: обновление локального снимка расписания при получении WS-сообщений, экспоненциальное переподключение сокета при восстановлении сети.

## 3. Используемый технологический стек
- **Backend:** Python 3.11, FastAPI 0.165.0, Uvicorn 0.54.0, Pydantic 2.14.4, Pydantic Settings 2.16.3, SQLite (`.data/pary.db`), Pytest 9.2.0.
- **Frontend:** Next.js 16.4.6, React 19.3.0, TypeScript 6.0.3, Tailwind CSS v4, Playwright 1.65.2 (E2E).

## 4. Архитектурные решения
1. **Единая БД и единая сессия.** Локально FastAPI и Next.js используют `.data/pary.db`, в production — существующую Turso. FastAPI работает с Turso через Hrana HTTP v2. Next.js выдаёт короткоживущий токен, привязанный к действующей сессии. Одноразовый билет WebSocket передаётся через подпротокол.
2. **Сохранение существующего Next.js-функционала:** регистрация/вход, коды восстановления, импорт PDF (`unpdf`), кот-помощник и Web Push сохранены в Next.js, а при публикации PDF-черновика Next.js уведомляет FastAPI через внутренний защищённый endpoint `/api/v1/internal/events`.

## 5. Работа FastAPI
- Точка входа: [`backend/main.py`](backend/main.py) с `lifespan`, `CORSMiddleware`, унифицированным обработчиком `HTTPException` и подключёнными роутерами (`health`, `groups`, `schedule`, `notifications`, `admin`, `ws`).
- Конфигурация: [`backend/config.py`](backend/config.py) на базе `pydantic-settings`, загрузка из `backend/.env`.
- Бизнес-логика: [`backend/services/schedule_service.py`](backend/services/schedule_service.py) и [`backend/services/notification_service.py`](backend/services/notification_service.py) с учётом часового пояса `UTC+12` и оптимистической блокировки версий (`409 SCHEDULE_CONFLICT`).

## 6. Работа React
- Централизованный клиент [`src/lib/api/client.ts`](src/lib/api/client.ts) направляет запросы расписания, деталей урока, истории изменений, профиля и админ-панели в FastAPI (`NEXT_PUBLIC_API_URL`), обрабатывает `401/403`, сетевые ошибки и офлайн-состояние.
- Подключённые экраны: [`ScheduleView`](src/components/schedule/schedule-view.tsx), [`LessonDetail`](src/components/lessons/lesson-detail.tsx), [`HistoryPanel`](src/components/changes/history.tsx), [`ProfileView`](src/components/profile/profile-view.tsx) и [`AdminView`](src/components/admin/admin-view.tsx).

## 7. Работа WebSocket
- На сервере: [`backend/routers/ws.py`](backend/routers/ws.py) проверяет `Origin` и сессию до `accept()`, регистрирует клиента в `ConnectionManager`, поддерживает `ping/pong` heartbeat.
- На клиенте: [`src/lib/ws/realtime.ts`](src/lib/ws/realtime.ts) управляет единым сокетом на вкладку, предотвращает дублирование подписок и использует экспоненциальную задержку переподключения. В `ScheduleView` удалён опрос `setInterval(..., 60000)` — обновления приходят мгновенно по WebSocket.

## 8. Работа ConnectionManager
[`backend/core/websocket_manager.py`](backend/core/websocket_manager.py) хранит активные подключения с блокировкой `asyncio.Lock` и индексами `_connections`, `_by_user`, `_by_group`. Повреждённые или закрытые сокеты автоматически удаляются при попытке отправки. Поддерживается обновление привязки к группе (`update_user_group`) при смене группы в профиле.

## 9. Реализация персональных и групповых уведомлений
- `send_to_group(group_id, event)` рассылает детали изменений (`lesson.cancelled`, `lesson.added`, `schedule.updated` и др.) **только** студентам изменённой группы.
- `send_to_user(user_id, event)` отправляет персональные события (`profile.updated`).
- `broadcast(event)` используется только для неперсонализированного уведомления `schedule.broadcast_notice` без передачи приватных заметок, посещаемости или содержимого пар других групп.

## 10. Настройка CORS
`CORSMiddleware` в [`backend/main.py`](backend/main.py) загружает список доменов из `CORS_ORIGINS` в `backend/.env` с `allow_credentials=True`. Дополнительно `is_ws_origin_allowed()` проверяет заголовок `Origin` при WebSocket handshake.

## 11. Результаты тестирования
- **Pytest (`backend/tests`):** 15 тестов. **Vitest:** 10 тестов.
- **TypeScript (`tsc --noEmit`):** 0 ошибок.
- **Production build (`next build`):** успешно.
- **Playwright E2E (`scripts/e2e_realtime.py`):** пройдено в 3 независимых браузерных контекстах; зафиксировано `0` перезагрузок страницы при отмене пары администратором, получение фреймов `lesson.cancelled` и `schedule.updated` целевым студентом и изоляция студента другой группы.
- Скриншоты сохранены в [`docs/screenshots/`](docs/screenshots/).

## 12. Соответствие критериям преподавателя
Подробная оценка по каждому критерию приведена в [`CRITERIA.md`](CRITERIA.md).

## 13. Оформление и визуальная проверка

Обычная светлая тема использует белые карточки на нейтральном фоне. Зеркальная светлая использует перламутровые градиенты и светлые отражения. У каждого стиля сохраняется тёмная палитра. Выбор применяется до первого кадра, сохраняется для пользователя и используется офлайн-страницей. Системный режим реагирует на изменение темы ОС.

Цвета компонентов определяются семантическими переменными. Карточки профиля текут по двум независимым колонкам на компьютере и в одной колонке на телефоне. Раньше общий селектор `.profile-section:has(> .settings-list)` ставил уведомления и кота-помощника в одну ячейку. Родитель панели расписания прозрачен. Каждый элемент управления имеет собственную поверхность.

Сценарий `scripts/e2e_appearance.py` сохраняет реальные снимки пяти экранов и проверяет фон, контраст текста, пересечение секций, горизонтальную прокрутку, сохранение темы и системный режим. Проверочные данные берутся из отдельной SQLite.

## 14. Проверка опубликованного приложения

Главная страница размещена на [Vercel](https://pary-kamchatka.vercel.app). [Swagger на Render](https://pary-fastapi-backend.onrender.com/docs) показывает REST API. Проверки с записью расписания выполняются на демонстрационных данных. Локальную проверку можно повторить по инструкции в README.
