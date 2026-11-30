import base64
import html
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from docx.shared import Cm, Pt, RGBColor
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SUBMISSION = ROOT / "СДАЧА_ФИНАЛЬНЫЙ_ПРОЕКТ_6.2"
SCREENSHOTS = SUBMISSION / "Скриншоты"
SCHEMES = SUBMISSION / "Схемы"


def _add_page_number(paragraph) -> None:
    run = paragraph.add_run()
    run.font.name = "Times New Roman"
    run.font.size = Pt(12)
    fld_char1 = parse_xml(r'<w:fldChar %s w:fldCharType="begin"/>' % nsdecls("w"))
    instr_text = parse_xml(r'<w:instrText %s xml:space="preserve"> PAGE </w:instrText>' % nsdecls("w"))
    fld_char2 = parse_xml(r'<w:fldChar %s w:fldCharType="separate"/>' % nsdecls("w"))
    fld_char3 = parse_xml(r'<w:fldChar %s w:fldCharType="end"/>' % nsdecls("w"))
    run._r.append(fld_char1)
    run._r.append(instr_text)
    run._r.append(fld_char2)
    run._r.append(fld_char3)


def _setup_doc() -> Document:
    doc = Document()
    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.0)
    section.bottom_margin = Cm(2.0)
    section.left_margin = Cm(2.5)
    section.right_margin = Cm(1.5)
    section.different_first_page_header_footer = True

    footer = section.footer
    p = footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _add_page_number(p)

    normal = doc.styles["Normal"]
    normal.font.name = "Times New Roman"
    normal.font.size = Pt(14)
    normal.font.color.rgb = RGBColor(0, 0, 0)
    normal.paragraph_format.line_spacing = 1.5
    normal.paragraph_format.space_after = Pt(6)

    return doc


def _heading(doc: Document, text: str, level: int = 1) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(14 if level == 1 else 10)
    p.paragraph_format.space_after = Pt(6)
    p.paragraph_format.line_spacing = 1.5
    p.paragraph_format.keep_with_next = True
    run = p.add_run(text)
    run.font.name = "Times New Roman"
    run.font.size = Pt(16 if level == 1 else 14)
    run.bold = True
    run.font.color.rgb = RGBColor(15, 23, 42)


def _para(doc: Document, text: str, bold: bool = False, align=WD_ALIGN_PARAGRAPH.JUSTIFY) -> None:
    p = doc.add_paragraph()
    p.alignment = align
    p.paragraph_format.line_spacing = 1.5
    p.paragraph_format.space_after = Pt(6)
    if align == WD_ALIGN_PARAGRAPH.JUSTIFY:
        p.paragraph_format.first_line_indent = Cm(1.25)
    run = p.add_run(text)
    run.font.name = "Times New Roman"
    run.font.size = Pt(14)
    run.bold = bold


def _bullet(doc: Document, text: str) -> None:
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.line_spacing = 1.5
    p.paragraph_format.space_after = Pt(3)
    run = p.add_run(text)
    run.font.name = "Times New Roman"
    run.font.size = Pt(14)


def _table(doc: Document, headers: list[str], rows: list[list[str]]) -> None:
    tbl = doc.add_table(rows=1, cols=len(headers))
    tbl.style = "Table Grid"
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    hdr_cells = tbl.rows[0].cells
    for i, h in enumerate(headers):
        hdr_cells[i].text = ""
        p = hdr_cells[i].paragraphs[0]
        p.paragraph_format.line_spacing = 1.15
        r = p.add_run(h)
        r.bold = True
        r.font.name = "Times New Roman"
        r.font.size = Pt(12)
        shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="E2E8F0"/>')
        hdr_cells[i]._tc.get_or_add_tcPr().append(shading)

    for row_data in rows:
        row_cells = tbl.add_row().cells
        for i, val in enumerate(row_data):
            row_cells[i].text = ""
            p = row_cells[i].paragraphs[0]
            p.paragraph_format.line_spacing = 1.15
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(12)
    doc.add_paragraph()


def _image(doc: Document, path: Path, caption: str, max_width_cm: float = 16.0, max_height_cm: float = 18.5) -> None:
    if not path.exists():
        return
    with Image.open(path) as im:
        w_px, h_px = im.size
    ratio = h_px / w_px if w_px else 1.0
    width_cm = max_width_cm
    height_cm = width_cm * ratio
    if height_cm > max_height_cm:
        height_cm = max_height_cm
        width_cm = height_cm / ratio

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(str(path), width=Cm(width_cm), height=Cm(height_cm))

    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(10)
    r = cap.add_run(caption)
    r.italic = True
    r.font.name = "Times New Roman"
    r.font.size = Pt(12)


def build_report_docx_and_pdf() -> None:
    doc = _setup_doc()

    # 1. Титульный лист
    for _ in range(3):
        doc.add_paragraph()
    _para(doc, "ИТОГОВЫЙ ПРОЕКТ ДИСЦИПЛИНЫ", bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)
    doc.add_paragraph()
    _para(doc, "Тема 6.2. Финальный проект:\nreal-time приложение на React + FastAPI", bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)
    doc.add_paragraph()
    _para(doc, "Дисциплина: Разработка на языке Python для React", align=WD_ALIGN_PARAGRAPH.CENTER)
    _para(doc, "Название приложения: «Пары» — real-time PWA-приложение расписания IT-колледжа", bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)
    for _ in range(4):
        doc.add_paragraph()
    _para(doc, "Выполнил: [ФИО студента]", align=WD_ALIGN_PARAGRAPH.RIGHT)
    _para(doc, "Группа: 24ИСв", align=WD_ALIGN_PARAGRAPH.RIGHT)
    _para(doc, "Проверил: [ФИО преподавателя]", align=WD_ALIGN_PARAGRAPH.RIGHT)
    for _ in range(3):
        doc.add_paragraph()
    _para(doc, "Год: 2026", align=WD_ALIGN_PARAGRAPH.CENTER)
    doc.add_page_break()

    # 2. Содержание
    _heading(doc, "Содержание", 1)
    toc_items = [
        "1. Введение",
        "2. Цель и задачи проекта",
        "3. Описание приложения",
        "4. Используемые технологии",
        "5. Архитектура проекта",
        "6. Структура FastAPI backend",
        "7. Реализация React frontend",
        "8. Реализация REST API",
        "9. Реализация WebSocket",
        "10. ConnectionManager",
        "11. Настройка CORS через .env",
        "12. Работа базы данных",
        "13. Реализация дополнительных технологий",
        "14. Демонстрация интерфейса",
        "15. Демонстрация real-time функциональности",
        "16. Тестирование",
        "17. Соответствие критериям задания",
        "18. Заключение",
        "19. Список использованных источников",
    ]
    for item in toc_items:
        _para(doc, item, align=WD_ALIGN_PARAGRAPH.LEFT)
    doc.add_page_break()

    # 3. Введение
    _heading(doc, "1. Введение", 1)
    _para(doc, "Современные образовательные веб-приложения требуют высокой отзывчивости и актуальности данных. При изменении учебного расписания (отмене пары, переносе аудитории или переходе на дистанционный формат) студенты должны получать обновлённую информацию без ручной перезагрузки страницы.")
    _para(doc, "В рамках итогового проекта дисциплины «Разработка на языке Python для React» существующее PWA-приложение расписания колледжа «Пары» было адаптировано к клиент-серверной архитектуре на базе React 19 / Next.js 16 и выделенного Python-бэкенда на FastAPI с поддержкой двунаправленной связи по протоколу WebSocket.")

    # 4. Цель и задачи проекта
    _heading(doc, "2. Цель и задачи проекта", 1)
    _para(doc, "Целью работы является интеграция FastAPI backend и real-time доставки событий через WebSocket в существующее PWA-приложение «Пары» с сохранением исходного дизайна, авторизации, базы данных и офлайн-режима.")
    _para(doc, "Для достижения цели решены следующие задачи:")
    for t in [
        "проведён аудит исходного проекта и составлена матрица соответствия требованиям;",
        "разработан модульный Python-backend на FastAPI (main.py, config.py, models/, routers/, services/, core/);",
        "настроена политика CORS через переменные окружения (.env) и проверка Origin для WebSocket;",
        "реализован ConnectionManager с поддержкой broadcast и targeted-рассылок (по group_id и user_id);",
        "подключены основные React-экраны к FastAPI REST API и единому WebSocket-клиенту с переподключением;",
        "выполнено автоматизированное тестирование (pytest, Vitest, Playwright, ESLint, TypeScript) и подготовлена документация.",
    ]:
        _bullet(doc, t)

    # 5. Описание приложения
    _heading(doc, "3. Описание приложения", 1)
    _para(doc, "«Пары» — это прогрессивное веб-приложение (PWA) для студентов и администраторов IT-колледжа, работающее в фиксированном часовом поясе UTC+12 (Etc/GMT-12). Приложение позволяет студентам просматривать расписание по дням и неделям, вести личные заметки к занятиям, отмечать посещаемость, отслеживать историю изменений и получать live-уведомления.")
    _para(doc, "Администратор в защищённой панели (/admin) может просматривать состояние недель по всем учебным группам, вносить ручные правки в расписание и импортировать расписание из PDF-файлов.")

    # 6. Используемые технологии
    _heading(doc, "4. Используемые технологии", 1)
    _table(
        doc,
        ["Слой", "Технология", "Назначение в проекте"],
        [
            ["Backend", "Python 3.11, FastAPI 0.165.0, Uvicorn 0.54.0", "Асинхронный REST API и WebSocket-сервер"],
            ["Валидация и настройки", "Pydantic 2.14.4, Pydantic Settings 2.16.3", "Строгая типизация схем и загрузка .env"],
            ["Frontend", "React 19.3.0, Next.js 16.4.6, TypeScript 6.0.3", "SPA/PWA-интерфейс, маршрутизация и сборка"],
            ["База данных", "SQLite (.data/pary.db), Drizzle ORM", "Хранение групп, пользователей, сессий, пар и изменений"],
            ["PWA и офлайн", "Service Worker (public/sw.js), localStorage", "Установка на устройство и просмотр кеша без сети"],
            ["Тестирование", "pytest, httpx, Vitest, Playwright, ESLint", "Модульные, интеграционные и двухвкладочные E2E-тесты"],
        ],
    )

    # 7. Архитектура проекта
    _heading(doc, "5. Архитектура проекта", 1)
    _para(doc, "Архитектура построена по принципу разделения ответственности между React/Next.js frontend (порт 3000) и FastAPI backend (порт 8000) при сохранении единой базы данных SQLite (.data/pary.db) и общей cookie-сессии pary_session (SHA-256 хеш токена в таблице sessions).")
    _image(doc, SCHEMES / "Архитектура_проекта.png", "Рисунок 1 — Архитектура приложения «Пары» и сценарий real-time обновления", 16.5)

    # 8. Структура FastAPI backend
    _heading(doc, "6. Структура FastAPI backend", 1)
    _para(doc, "Серверная часть на Python расположена в каталоге backend/ и разделена на слои конфигурации, ядра безопасности и WebSocket, Pydantic-моделей, роутеров, бизнес-сервисов и тестов.")
    _image(doc, SCREENSHOTS / "06_Структура_backend.png", "Рисунок 2 — Структура файлов backend/ и ответ /health", 15.5)

    # 9. Реализация React frontend
    _heading(doc, "7. Реализация React frontend", 1)
    _para(doc, "Централизованный API-клиент src/lib/api/client.ts направляет запросы расписания, деталей занятия, истории изменений, профиля и администрирования на FastAPI (/api/v1/*) с передачей credentials: 'include' и обработкой кодов 401/403/409 и офлайн-режима.")
    _para(doc, "К FastAPI подключены 4 экрана приложения: ScheduleView (расписание), LessonDetail (подробная информация о занятии), HistoryPanel / ProfileView (уведомления, история изменений и смена группы) и AdminView (панель администратора).")

    # 10. Реализация REST API
    _heading(doc, "8. Реализация REST API", 1)
    _table(
        doc,
        ["Метод и путь", "Назначение", "Доступ"],
        [
            ["GET /health", "Проверка состояния сервера, БД и WebSocket", "Публичный"],
            ["GET /api/v1/groups", "Список учебных групп колледжа", "Публичный"],
            ["GET /api/v1/schedule", "Расписание группы на выбранную неделю", "Авторизованный"],
            ["GET /api/v1/schedule/overview", "Ближайшие занятия и статус публикации", "Авторизованный"],
            ["GET /api/v1/lessons/{id}", "Карточка занятия с заметкой и историей", "Авторизованный (своя группа)"],
            ["PATCH /api/v1/lessons/{id}/note, /attendance", "Сохранение личной заметки и посещаемости", "Авторизованный"],
            ["GET /api/v1/changes, POST /changes/read", "История изменений и отметка прочтения", "Авторизованный"],
            ["PATCH /api/v1/profile", "Смена учебной группы и настроек уведомлений", "Авторизованный"],
            ["GET / PATCH /api/v1/admin/schedule", "Редактирование расписания и рассылка WS-событий", "Администратор"],
        ],
    )
    _image(doc, SCREENSHOTS / "05_Swagger_FastAPI.png", "Рисунок 3 — Автоматическая документация REST API в Swagger UI", 16.0)

    # 11. Реализация WebSocket
    _heading(doc, "9. Реализация WebSocket", 1)
    _para(doc, "WebSocket-канал реализован в backend/routers/ws.py по адресу /ws. Перед подтверждением соединения (accept) сервер проверяет заголовок Origin по списку CORS_ORIGINS и валидирует сессию пользователя по cookie pary_session или query-параметру token. На клиенте модуль src/lib/ws/realtime.ts поддерживает одно соединение на вкладку, heartbeat ping/pong (каждые 25 с) и экспоненциальную задержку переподключения (1–30 с).")
    _image(doc, SCREENSHOTS / "07_WebSocket_или_SSE.png", "Рисунок 4 — Реальные JSON-фреймы, полученные клиентом через WebSocket", 15.5)

    # 12. ConnectionManager
    _heading(doc, "10. ConnectionManager", 1)
    _para(doc, "Класс ConnectionManager (backend/core/websocket_manager.py) индексирует активные подключения в структурах _connections, _by_user и _by_group под защитой asyncio.Lock. Поддерживаются методы broadcast (неперсонализированное уведомление schedule.broadcast_notice), send_to_group (targeted-события конкретной учебной группе) и send_to_user (персональные события профиля). Недоступные сокеты автоматически удаляются при ошибке отправки.")

    # 13. Настройка CORS через .env
    _heading(doc, "11. Настройка CORS через .env", 1)
    _para(doc, "Список разрешённых источников загружается из переменной CORS_ORIGINS в backend/.env через класс Settings в backend/config.py. В CORSMiddleware включено allow_credentials=True и запрещено использование wildcard '*' для защищённых запросов с cookie. Для WebSocket-соединений дополнительно применяется проверка Origin в функции is_ws_origin_allowed().")

    # 14. Работа базы данных
    _heading(doc, "12. Работа базы данных", 1)
    _para(doc, "Проект использует существующую реляционную базу данных SQLite (.data/pary.db) со схемой из 15 миграций Drizzle (groups, users, sessions, schedule_weeks, lessons, schedule_changes, change_reads, lesson_notes, attendance, notification_preferences). При сохранении изменений администраторской панелью используется транзакция BEGIN IMMEDIATE и оптимистическая блокировка по полю version (при конфликте возвращается HTTP 409 SCHEDULE_CONFLICT).")

    # 15. Дополнительные технологии
    _heading(doc, "13. Реализация дополнительных технологий", 1)
    _para(doc, "Дополнительно к базовому WebSocket реализованы targeted-уведомления отдельно от общего broadcast: события lesson.added, lesson.cancelled, lesson.restored, lesson.moved, lesson.time_changed, lesson.room_changed, lesson.teacher_changed, lesson.delivery_changed и schedule.updated доставляются строго участникам изменённой группы. Также сохранены PWA-манифест, Service Worker и автоматическое обновление локального офлайн-кеша при получении WS-событий.")

    # 16. Демонстрация интерфейса
    _heading(doc, "14. Демонстрация интерфейса", 1)
    _image(doc, SCREENSHOTS / "01_Главная_страница.png", "Рисунок 5 — Главная страница приложения (экран расписания)", 15.5)
    _image(doc, SCREENSHOTS / "02_Второй_экран.png", "Рисунок 6 — Второй экран: подробная карточка занятия", 15.5)
    _image(doc, SCREENSHOTS / "03_Третий_экран.png", "Рисунок 7 — Третий экран: история изменений расписания", 15.5)
    _image(doc, SCREENSHOTS / "04_Дополнительный_функционал.png", "Рисунок 8 — Панель администратора (/admin)", 15.5)

    # 17. Демонстрация real-time
    _heading(doc, "15. Демонстрация real-time функциональности", 1)
    _para(doc, "В рамках проверки администратор отменил первое занятие в группе 26 Д через FastAPI. В открытой вкладке студента этой же группы карточка пары мгновенно получила бейдж «ОТМЕНЕНО» и статусную строку «Расписание обновлено в реальном времени» без перезагрузки страницы (0 перезагрузок в Playwright).")
    _image(doc, SCREENSHOTS / "08_Realtime_до_изменения.png", "Рисунок 9 — Расписание студента до изменения администратором", 15.5)
    _image(doc, SCREENSHOTS / "09_Realtime_после_изменения.png", "Рисунок 10 — Расписание студента после отмены пары (без перезагрузки)", 15.5)

    # 18. Тестирование
    _heading(doc, "16. Тестирование", 1)
    _table(
        doc,
        ["Инструмент", "Область проверки", "Результат"],
        [
            ["pytest (backend/tests)", "REST API, CORS, роли, 409-конфликт, Turso Hrana, секреты, WebSocket, изоляция групп", "15 passed"],
            ["Vitest (src/domain/__tests__)", "Доменная логика дат UTC+12, статусов пар, кота и изменений", "5 passed"],
            ["TypeScript (tsc --noEmit)", "Строгая проверка типов frontend", "0 ошибок"],
            ["ESLint (eslint .)", "Статический анализ качества кода", "0 ошибок, 0 предупреждений"],
            ["Next.js build (16.4.6)", "Production-сборка приложения", "Успешно"],
            ["Playwright E2E (3 контекста)", "Синхронизация в реальном времени, WS-фреймы, изоляция групп", "PASSED (0 перезагрузок)"],
        ],
    )
    _image(doc, SCREENSHOTS / "10_Результаты_тестирования.png", "Рисунок 11 — Результаты автоматизированного тестирования (pytest и Vitest)", 15.5)

    # 19. Соответствие критериям
    _heading(doc, "17. Соответствие критериям задания", 1)
    _para(doc, "Проект соответствует всем обязательным техническим критериям (максимум 36 технических баллов): структура FastAPI, WebSocket + ConnectionManager, подключение 4 экранов React к FastAPI и мгновенные обновления интерфейса без перезагрузки. Детальный разбор приведён в отдельном документе «Соответствие_критериям.docx».")

    # 20. Заключение
    _heading(doc, "18. Заключение", 1)
    _para(doc, "В ходе работы существующее PWA-приложение «Пары» было успешно интегрировано с FastAPI backend и WebSocket. Все основные пользовательские сценарии работают в реальном времени, сохранена совместимость с локальной базой данных, авторизацией и офлайн-кешем, а работоспособность подтверждена модульными и сквозными тестами.")

    # 21. Источники
    _heading(doc, "19. Список использованных источников", 1)
    sources = [
        "1. Официальная документация FastAPI — https://fastapi.tiangolo.com/",
        "2. Документация Pydantic v2 — https://docs.pydantic.dev/",
        "3. Документация React — https://react.dev/",
        "4. Документация Next.js — https://nextjs.org/docs",
        "5. Спецификация WebSocket API (MDN) — https://developer.mozilla.org/docs/Web/API/WebSocket",
        "6. Документация Playwright — https://playwright.dev/python/",
    ]
    for s in sources:
        _para(doc, s, align=WD_ALIGN_PARAGRAPH.LEFT)

    docx_path = SUBMISSION / "Отчёт_Финальный_проект_6.2.docx"
    doc.save(str(docx_path))

    # Build matching PDF via Playwright Chromium
    _build_pdf(doc)


def _build_pdf(doc: Document) -> None:
    parts: list[str] = []
    img_map = {
        "Рисунок 1": SCHEMES / "Архитектура_проекта.png",
        "Рисунок 2": SCREENSHOTS / "06_Структура_backend.png",
        "Рисунок 3": SCREENSHOTS / "05_Swagger_FastAPI.png",
        "Рисунок 4": SCREENSHOTS / "07_WebSocket_или_SSE.png",
        "Рисунок 5": SCREENSHOTS / "01_Главная_страница.png",
        "Рисунок 6": SCREENSHOTS / "02_Второй_экран.png",
        "Рисунок 7": SCREENSHOTS / "03_Третий_экран.png",
        "Рисунок 8": SCREENSHOTS / "04_Дополнительный_функционал.png",
        "Рисунок 9": SCREENSHOTS / "08_Realtime_до_изменения.png",
        "Рисунок 10": SCREENSHOTS / "09_Realtime_после_изменения.png",
        "Рисунок 11": SCREENSHOTS / "10_Результаты_тестирования.png",
    }

    # Build clean HTML matching the exact DOCX content and typography
    parts.append("""
    <div class="title-page">
      <div style="margin-top: 40mm; font-weight: bold; text-align: center;">ИТОГОВЫЙ ПРОЕКТ ДИСЦИПЛИНЫ</div>
      <div style="margin-top: 14mm; font-weight: bold; font-size: 16pt; text-align: center;">Тема 6.2. Финальный проект:<br/>real-time приложение на React + FastAPI</div>
      <div style="margin-top: 10mm; text-align: center;">Дисциплина: Разработка на языке Python для React</div>
      <div style="margin-top: 8mm; font-weight: bold; text-align: center;">Название приложения: «Пары» — real-time PWA-приложение расписания IT-колледжа</div>
      <div style="margin-top: 42mm; text-align: right; line-height: 1.8;">
        Выполнил: [ФИО студента]<br/>
        Группа: 24ИСв<br/>
        Проверил: [ФИО преподавателя]
      </div>
      <div style="margin-top: 32mm; text-align: center;">Год: 2026</div>
    </div>
    <div class="page-break"></div>
    """)

    start_idx = next(i for i, p in enumerate(doc.paragraphs) if p.text.strip() == "Содержание")
    for p in doc.paragraphs[start_idx:]:
        txt = p.text.strip()
        if not txt:
            continue
        if txt == "Содержание":
            parts.append("<h1>Содержание</h1>")
            continue
        is_heading = any(r.bold and r.font.size == Pt(16) for r in p.runs)
        if is_heading:
            if txt.startswith("1. Введение"):
                parts.append('<div class="page-break"></div>')
            parts.append(f"<h1>{html.escape(txt)}</h1>")
        elif txt.startswith("Рисунок "):
            key = txt.split("—")[0].strip()
            img_path = img_map.get(key)
            assert img_path and img_path.exists(), f"Missing image for caption: {txt}"
            b64 = base64.b64encode(img_path.read_bytes()).decode("ascii")
            uri = f"data:image/png;base64,{b64}"
            parts.append(
                f'<figure><img src="{uri}"/><figcaption>{html.escape(txt)}</figcaption></figure>'
            )
        elif p.style and p.style.name == "List Bullet":
            parts.append(f'<p class="bullet">• {html.escape(txt)}</p>')
        else:
            cls = "plain" if txt[0].isdigit() or txt.startswith("19.") else "body"
            parts.append(f'<p class="{cls}">{html.escape(txt)}</p>')

    # Append tables in their logical spots by rendering full structured HTML
    # (tables from doc.tables)
    tables_html: list[str] = []
    for tbl in doc.tables:
        rows_h = []
        for idx, row in enumerate(tbl.rows):
            tag = "th" if idx == 0 else "td"
            cells = "".join(f"<{tag}>{html.escape(c.text.strip())}</{tag}>" for c in row.cells)
            rows_h.append(f"<tr>{cells}</tr>")
        tables_html.append(f"<table>{''.join(rows_h)}</table>")

    # Insert tables after their section headings
    body_html = "\n".join(parts)
    markers = [
        ("<h1>4. Используемые технологии</h1>", tables_html[0]),
        ("<h1>8. Реализация REST API</h1>", tables_html[1]),
        ("<h1>16. Тестирование</h1>", tables_html[2]),
    ]
    for marker, tbl_h in markers:
        body_html = body_html.replace(marker, f"{marker}\n{tbl_h}", 1)

    full_html = f"""<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8"/>
<style>
  @page {{ size: A4; margin: 20mm 15mm 20mm 25mm; }}
  body {{ font-family: 'Times New Roman', Times, serif; font-size: 14pt; line-height: 1.5; color: #000; margin: 0; }}
  .title-page {{ page-break-after: always; }}
  .page-break {{ page-break-before: always; }}
  h1 {{ font-size: 16pt; font-weight: bold; color: #0f172a; margin: 14pt 0 6pt; page-break-after: avoid; }}
  p.body {{ text-align: justify; text-indent: 12.5mm; margin: 0 0 6pt; }}
  p.plain {{ text-align: left; margin: 0 0 4pt; }}
  p.bullet {{ text-align: left; margin: 0 0 3pt 8mm; }}
  table {{ width: 100%; border-collapse: collapse; margin: 8pt 0 12pt; font-size: 11.5pt; line-height: 1.25; page-break-inside: avoid; }}
  th, td {{ border: 1px solid #475569; padding: 5pt 6pt; text-align: left; vertical-align: top; }}
  th {{ background: #e2e8f0; font-weight: bold; }}
  figure {{ margin: 8pt 0 12pt; text-align: center; page-break-inside: avoid; }}
  figure img {{ max-width: 100%; max-height: 115mm; border: 1px solid #cbd5e1; }}
  figcaption {{ font-style: italic; font-size: 12pt; margin-top: 4pt; }}
</style>
</head>
<body>{body_html}</body>
</html>"""

    pdf_path = SUBMISSION / "Отчёт_Финальный_проект_6.2.pdf"
    img_count = full_html.count("<img ")
    assert img_count == 11, f"Expected 11 images in PDF HTML, found {img_count}"
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.set_content(full_html, wait_until="load")
        widths = page.evaluate("Array.from(document.images).map(i => i.naturalWidth)")
        assert len(widths) == 11 and all(w > 100 for w in widths), f"Broken images in PDF: {widths}"
        page.pdf(
            path=str(pdf_path),
            format="A4",
            print_background=True,
            display_header_footer=True,
            header_template="<span></span>",
            footer_template='<div style="width:100%;text-align:center;font-family:\'Times New Roman\';font-size:11pt;"><span class="pageNumber"></span></div>',
            margin={"top": "20mm", "bottom": "20mm", "left": "25mm", "right": "15mm"},
        )
        browser.close()


def build_criteria_docx() -> None:
    doc = _setup_doc()
    _heading(doc, "Соответствие критериальному листу задания", 1)
    _para(doc, "Дисциплина: Разработка на языке Python для React. Тема 6.2: Финальный проект: real-time приложение на React + FastAPI. Приложение: «Пары».")
    _para(doc, "Примечание: в данном курсе устная защита не проводится. Итоговую оценку (включая начисление 4 баллов по критерию 5) определяет преподаватель по результатам проверки кода, тестов и документации.")

    _table(
        doc,
        ["Критерий (макс. балл)", "Реализация в проекте", "Файлы исходного кода", "Проверка и результат", "Скриншот"],
        [
            [
                "1. Backend: структура и работоспособность (10 б.)",
                "FastAPI backend со структурой main.py, config.py, models/, routers/, services/, core/, CORS через .env, Swagger UI, /health.",
                "backend/main.py, backend/config.py, backend/models/schemas.py, backend/routers/*",
                "pytest backend/tests/test_api.py + test_turso_and_security.py: 12/12 passed; GET /health -> 200 OK",
                "05_Swagger_FastAPI.png, 06_Структура_backend.png",
            ],
            [
                "2. Backend: real-time технология (10 б.)",
                "WebSocket /ws и ConnectionManager (connect, disconnect, broadcast, send_to_group, send_to_user, Origin и одноразовый WS-тикет).",
                "backend/core/websocket_manager.py, backend/routers/ws.py, backend/routers/admin.py",
                "pytest backend/tests/test_websocket.py: 3/3 passed (всего 15/15 pytest passed)",
                "07_WebSocket_или_SSE.png",
            ],
            [
                "3. Frontend: подключение к backend (10 б.)",
                "Централизованный API-клиент api (NEXT_PUBLIC_API_URL / VITE_API_URL), к FastAPI подключены 4 экрана: Расписание, Карточка пары, История/Профиль, Админка.",
                "src/lib/api/client.ts, schedule-view.tsx, lesson-detail.tsx, history.tsx, profile-view.tsx, admin-view.tsx",
                "tsc --noEmit (0 ошибок), eslint . (0 ошибок), next build (успешно)",
                "01_Главная_страница.png, 02_Второй_экран.png, 03_Третий_экран.png",
            ],
            [
                "4. Frontend: real-time функциональность (6 б.)",
                "Единый WS-клиент useRealtime с экспоненциальным переподключением, обновление React-состояния и офлайн-кеша без перезагрузки.",
                "src/lib/ws/realtime.ts, src/components/schedule/schedule-view.tsx",
                "Playwright E2E (3 контекста): 0 перезагрузок страницы при отмене пары",
                "08_Realtime_до_изменения.png, 09_Realtime_после_изменения.png",
            ],
            [
                "5. Защита проекта (4 б.)",
                "Подготовлены отчёт DOCX/PDF, схема архитектуры, демонстрационное видео MP4, скриншоты, README и критериальный лист.",
                "Отчёт_Финальный_проект_6.2.docx/.pdf, Демонстрация_проекта.mp4",
                "Устная защита не предусмотрена; оценка определяется преподавателем",
                "10_Результаты_тестирования.png",
            ],
        ],
    )
    doc.save(str(SUBMISSION / "Соответствие_критериям.docx"))


if __name__ == "__main__":
    SUBMISSION.mkdir(parents=True, exist_ok=True)
    build_report_docx_and_pdf()
    build_criteria_docx()
    print("DOCX, PDF, and Criteria DOCX generated successfully!")
