'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, Bell, CalendarDays, ChartNoAxesColumnIncreasing, ChevronLeft, ChevronRight, Clock3, GraduationCap, MapPin, NotebookPen, UserRound } from 'lucide-react';
import { addDays, clock, dateKey, dayIndex, formatDate, weekStart } from '@/domain/dates';
import type { AttendanceMark, Group } from '@/domain/types';
import { GroupPicker } from '@/components/ui/group-picker';
import { Dialog } from '@/components/ui/dialog';
import { SwipeDays } from '@/components/schedule/swipe-days';
import './desktop-concept.css';

type PreviewLesson = { slot: number; start: string; end: string; subject: string; teacher: string; room: string };
type Tab = 'schedule' | 'attendance' | 'profile';
const referenceWeek = '2026-10-12';
const groupNames = ['24 Д', '24 ИБ', '24 ИСп', '24 ИСв', '25 Д', '25 ИБ', '25 ИСп', '25.11 Д', '25.11 ИСв', '26 ИИ', '26 Д', '26 ИБ', '26 ИС', '26.11 Д'];
const groups: Group[] = groupNames.map(name => ({ id: name, name }));
const weekLessons: PreviewLesson[][] = [
  [
    { slot: 1, start: '09:00', end: '10:35', subject: 'ИТ в современном мире', teacher: 'Яковлева А.В.', room: '506' },
    { slot: 2, start: '10:45', end: '12:20', subject: 'История', teacher: 'Дробышева Е.Д.', room: '502' },
    { slot: 3, start: '12:30', end: '14:05', subject: 'ИТ в современном мире', teacher: 'Яковлева А.В.', room: '407' },
    { slot: 5, start: '16:20', end: '17:55', subject: 'Фронтенд-разработка: HTML, CSS, JavaScript', teacher: 'Александров Ю.А.', room: '506' },
  ],
  [
    { slot: 1, start: '09:00', end: '10:35', subject: 'Бизнес в сфере креативных индустрий', teacher: 'Кан Е.В.', room: '407' },
    { slot: 2, start: '10:45', end: '12:20', subject: 'Физическая культура', teacher: 'Злобина У.И.', room: '102' },
    { slot: 4, start: '14:40', end: '16:15', subject: 'Создание растровой и векторной графики', teacher: 'Яковлева А.В.', room: '406' },
    { slot: 5, start: '16:20', end: '17:55', subject: 'Создание растровой и векторной графики', teacher: 'Яковлева А.В.', room: '406' },
  ],
  [],
  [
    { slot: 1, start: '09:00', end: '10:35', subject: 'Бизнес в сфере креативных индустрий', teacher: 'Кан Е.В.', room: '507' },
    { slot: 2, start: '10:45', end: '12:20', subject: 'Правовые аспекты работы цифрового дизайнера', teacher: 'Кан Е.В.', room: '507' },
    { slot: 3, start: '12:30', end: '14:05', subject: 'UX/UI. Проект', teacher: 'Лобашевская В.А.', room: '302' },
    { slot: 4, start: '14:40', end: '16:15', subject: 'Web-design', teacher: 'Лобашевская В.А.', room: '302' },
    { slot: 5, start: '16:20', end: '17:55', subject: 'UX/UI. Проект', teacher: 'Лобашевская В.А.', room: '302' },
  ],
  [
    { slot: 2, start: '10:45', end: '12:20', subject: 'Английский язык', teacher: 'Карабанова А.А.', room: '504' },
    { slot: 3, start: '12:30', end: '14:05', subject: 'Основы композиции и типографики', teacher: 'Яковлева А.В.', room: '407' },
  ],
  [
    { slot: 1, start: '09:00', end: '10:35', subject: 'Английский язык', teacher: 'Карабанова А.А.', room: '504' },
    { slot: 2, start: '10:45', end: '12:20', subject: 'Английский язык', teacher: 'Карабанова А.А.', room: '504' },
  ],
];
const tabs = [
  { id: 'schedule', name: 'Расписание', icon: CalendarDays },
  { id: 'attendance', name: 'Посещаемость', icon: ChartNoAxesColumnIncreasing },
  { id: 'profile', name: 'Профиль', icon: UserRound },
] as const;
const markNames: Record<AttendanceMark, string> = { present: 'Был', absent: 'Не был', cancelled: 'Отменили' };
const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00+12:00`);
const lessonsFor = (date: string) => weekLessons[dayIndex(date)] ?? [];

export function DesktopConcept() {
  const [tab, setTab] = useState<Tab>('schedule');
  const [date, setDate] = useState(addDays(referenceWeek, 1));
  const [view, setView] = useState<'day' | 'week'>('day');
  const [groupId, setGroupId] = useState('24 Д');
  const [now, setNow] = useState<number | null>(null);
  const [selected, setSelected] = useState<{ date: string; lesson: PreviewLesson } | null>(null);
  const [marks, setMarks] = useState<Record<string, AttendanceMark>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState('');
  const [saved, setSaved] = useState(false);
  const [reminders, setReminders] = useState(true);
  const week = weekStart(date);
  const lessons = lessonsFor(date);
  const total = weekLessons.reduce((sum, rows) => sum + rows.length, 0);
  const upcoming = lessons.find(lesson => now !== null && at(date, lesson.end) > now);
  const next = upcoming ?? lessons[0];
  const weekType = Math.abs(Math.round((Date.parse(week) - Date.parse(referenceWeek)) / 604800000)) % 2 === 0 ? 'Верхняя неделя' : 'Нижняя неделя';
  const finished = now === null ? 0 : lessons.filter(lesson => at(date, lesson.end) <= now).length;
  const studyMinutes = lessons.reduce((sum, lesson) => sum + minutes(lesson.end) - minutes(lesson.start), 0);
  const title = tabs.find(item => item.id === tab)?.name ?? 'Расписание';
  const keyFor = (value: { date: string; lesson: PreviewLesson }) => `${value.date}-${value.lesson.slot}`;

  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const timer = setInterval(update, 15000);
    return () => clearInterval(timer);
  }, []);

  function openLesson(lesson: PreviewLesson, lessonDate = date) {
    const selection = { date: lessonDate, lesson };
    setDraft(notes[keyFor(selection)] ?? '');
    setSaved(false);
    setSelected(selection);
  }
  function shiftWeek(direction: -1 | 1) { setDate(addDays(date, direction * 7)); }
  function renderDay(day: string) {
    const rows = lessonsFor(day);
    return <div className="dc-day-list">
      <header className="dc-day-heading"><div><h2>{formatDate(day, { weekday: 'long' })}</h2><p>{formatDate(day, { day: 'numeric', month: 'long', year: 'numeric' })}</p></div><span className="dc-count">{rows.length} {rows.length === 1 ? 'пара' : rows.length > 1 && rows.length < 5 ? 'пары' : 'пар'}</span></header>
      <div className="dc-lessons">{rows.map((lesson, index) => {
        const lessonKey = `${day}-${lesson.slot}`;
        const isNext = day === date && upcoming?.slot === lesson.slot;
        const gap = index > 0 ? minutes(lesson.start) - minutes(rows[index - 1].end) : 0;
        return <div key={lesson.slot}>
          {gap >= 30 && <div className="dc-break"><Clock3 size={14}/><span>Большой перерыв</span><small>{gap >= 60 ? `${Math.floor(gap / 60)} ч ${gap % 60 ? `${gap % 60} мин` : ''}` : `${gap} мин`}</small></div>}
          <button className="dc-lesson" data-day-swipe-card data-active={isNext || undefined} onClick={() => openLesson(lesson, day)}>
            <div className="dc-lesson-time"><span>ПАРА {lesson.slot}</span><strong>{lesson.start}</strong><small>{lesson.end}</small></div>
            <div className="dc-lesson-body"><h3>{lesson.subject}</h3><div className="dc-lesson-meta"><span><UserRound size={14}/>{lesson.teacher}</span><span><MapPin size={14}/>Ауд. {lesson.room}</span></div></div>
            <div className="dc-lesson-tail">{marks[lessonKey] ? <span className="dc-pill">{markNames[marks[lessonKey]]}</span> : isNext ? <span className="dc-pill">Далее</span> : null}{notes[lessonKey] && <NotebookPen size={16}/>}<ArrowUpRight size={18}/></div>
          </button>
        </div>;
      })}</div>
      {rows.length === 0 && <div className="dc-empty"><CalendarDays size={32}/><h3>День для своих планов</h3><p>На этот день пар нет.</p><button className="dc-button" onClick={() => setDate(addDays(day, 1))}>Следующий день <ArrowRight size={16}/></button></div>}
      <p className="dc-footnote"><span/>Расписание автоматически обновляется после публикации</p>
    </div>;
  }

  return <div className="dc-shell">
    <aside className="dc-rail">
      <div className="dc-brand"><span className="dc-logo">п</span><div><strong>Пары</strong><small>Твой учебный ритм</small></div></div>
      <p className="dc-rail-caption">ЛИЧНОЕ ПРОСТРАНСТВО</p>
      <nav className="dc-nav" aria-label="Основная навигация концепции">{tabs.map(({ id, name, icon: Icon }) => <button key={id} className={tab === id ? 'is-active' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}><Icon size={20}/><span>{name}</span></button>)}</nav>
      <div className="dc-rail-bottom"><div className="dc-local"><span/><div><strong>Камчатка</strong><small>Время колледжа · UTC+12</small></div></div><button className="dc-account" onClick={() => setTab('profile')}><span className="dc-avatar">А</span><div><strong>JYRO</strong><small>Группа {groupId}</small></div><ChevronRight size={17}/></button></div>
    </aside>
    <main className="dc-main">
      <header className="dc-topbar"><div><span className="dc-breadcrumb">IT-колледж / Личный кабинет</span><h1>{title}</h1><p>{tab === 'schedule' ? 'Весь учебный день — перед глазами.' : tab === 'attendance' ? 'Твой ритм учёбы в цифрах.' : 'Всё, что делает Пары твоими.'}</p></div><div className="dc-topbar-right"><span className="dc-preview">Концепция</span><div className="dc-clock"><strong>{now === null ? '—:—' : clock(now)}</strong><small>Камчатка · UTC+12</small></div></div></header>
      {tab === 'schedule' && <>
        <section className="dc-toolbar" aria-label="Управление расписанием"><div className="dc-week-controls"><button className="dc-button" aria-label="Предыдущая неделя" onClick={() => shiftWeek(-1)}><ChevronLeft size={18}/></button><div><strong>{formatDate(week)} — {formatDate(addDays(week, 5))}</strong><small>{weekType}</small></div><button className="dc-button" aria-label="Следующая неделя" onClick={() => shiftWeek(1)}><ChevronRight size={18}/></button></div><div className="dc-tools"><button className="dc-button" onClick={() => setDate(now === null ? addDays(referenceWeek, 1) : dateKey(now))}>Сегодня</button><div className="dc-view-switch" role="group" aria-label="Вид расписания"><button className={view === 'day' ? 'is-active' : ''} aria-pressed={view === 'day'} onClick={() => setView('day')}>День</button><button className={view === 'week' ? 'is-active' : ''} aria-pressed={view === 'week'} onClick={() => setView('week')}>Неделя</button></div><GroupPicker groups={groups} value={groupId} onChange={setGroupId}/></div></section>
        {view === 'day' ? <>
          <section className="dc-days" aria-label="Дни учебной недели">{weekLessons.map((rows, index) => { const day = addDays(week, index); return <button key={day} className={`dc-day ${day === date ? 'is-selected' : ''} ${now !== null && day === dateKey(now) ? 'is-today' : ''}`} aria-pressed={day === date} aria-label={formatDate(day, { weekday: 'long', day: 'numeric', month: 'long' })} onClick={() => setDate(day)}><span>{formatDate(day, { weekday: 'short' })}</span><strong>{Number(day.slice(-2))}</strong><small>{rows.length ? `${rows.length} ${rows.length < 5 ? 'пары' : 'пар'}` : 'Свободно'}</small><i/></button>; })}</section>
          <section className="dc-schedule-layout"><SwipeDays date={date} renderDay={renderDay} onNavigate={setDate}/><aside className="dc-insights">
            {next ? <article className="dc-next"><p className="dc-card-kicker"><span/>{now !== null && at(date, next.start) > now ? 'СЛЕДУЮЩАЯ ПАРА' : 'ПЛАН НА ДЕНЬ'}</p><h2>{next.subject}</h2><p>{next.teacher}</p><div className="dc-next-time"><strong>{next.start}</strong><span>— {next.end}</span></div><div className="dc-next-location"><MapPin size={16}/><span>Аудитория {next.room}</span><button aria-label="Открыть следующую пару" onClick={() => openLesson(next)}><ArrowUpRight size={19}/></button></div></article> : <article className="dc-next"><p className="dc-card-kicker">СВОБОДНЫЙ ДЕНЬ</p><h2>Можно выдохнуть.</h2><p>Сегодня время для своих планов.</p></article>}
            <article className="dc-overview"><h3>Твой день</h3><div className="dc-overview-number"><strong>{lessons.length}</strong><small>{lessons.length === 4 ? 'пары' : 'пар'} в расписании</small></div><div className="dc-progress" role="progressbar" aria-label="Завершённые пары" aria-valuemin={0} aria-valuemax={lessons.length || 1} aria-valuenow={finished}><div style={{ width: `${lessons.length ? finished / lessons.length * 100 : 0}%` }}/></div><div className="dc-facts"><div><span>Учебное время</span><strong>{Math.floor(studyMinutes / 60)} ч {studyMinutes % 60} мин</strong></div><div><span>Окончание занятий</span><strong>{lessons.at(-1)?.end ?? '—'}</strong></div><div><span>За неделю</span><strong>{total} пар</strong></div></div></article>
            <article className="dc-note"><NotebookPen size={20}/><h3>Место для важного</h3><p>Открой пару, чтобы оставить заметку или отметить посещение.</p><button className="dc-button" disabled={!next} onClick={() => next && openLesson(next)}>Открыть пару <ArrowRight size={16}/></button></article>
          </aside></section>
        </> : <section className="dc-week-grid" aria-label="Обзор недели">{weekLessons.map((rows, index) => { const day = addDays(week, index); return <button key={day} className="dc-week-card" onClick={() => { setDate(day); setView('day'); }}><header><h3>{formatDate(day, { weekday: 'long' })}</h3><span>{Number(day.slice(-2))}</span></header><div className="dc-week-mini">{rows.map(lesson => <div key={lesson.slot}><time>{lesson.start}</time><strong>{lesson.subject}</strong><small>Ауд. {lesson.room}</small></div>)}{rows.length === 0 && <p>Пар нет — свободный день</p>}</div></button>; })}</section>}
      </>}
      {tab === 'attendance' && <>
        <section className="dc-stat-grid"><article className="dc-stat"><span>Посещаемость</span><strong>90<span>%</span></strong><small>Октябрь 2026</small></article><article className="dc-stat"><span>Посетил</span><strong>18</strong><small>Учебных пар</small></article><article className="dc-stat"><span>Пропустил</span><strong>2</strong><small>Без отменённых пар</small></article></section>
        <section className="dc-report"><header className="dc-day-heading"><div><h2>Последние отметки</h2><p>Личная история посещений</p></div><span className="dc-count">Октябрь</span></header>{weekLessons[1].slice(0, 3).map((lesson, index) => <div className="dc-report-row" key={lesson.slot}><span>{lesson.start}</span><div><strong>{lesson.subject}</strong><small>13 октября · {lesson.teacher}</small></div><span className="dc-pill">{index === 2 ? 'Не был' : 'Был'}</span></div>)}</section>
      </>}
      {tab === 'profile' && <section className="dc-profile-layout">
        <article className="dc-profile-panel"><span className="dc-profile-avatar">А</span><h2>JYRO</h2><p>Твой личный профиль</p><div className="dc-profile-line"><div><span>Учебная группа</span><strong>{groupId}</strong></div><GraduationCap size={22}/></div><label className="dc-profile-label" htmlFor="concept-profile-group">Выбрать группу</label><GroupPicker id="concept-profile-group" groups={groups} value={groupId} onChange={setGroupId}/><p className="dc-detail-hint">В концепции выбор меняет только внешний вид.</p></article>
        <article className="dc-profile-panel"><Bell size={27}/><h2>Предпочтения</h2><p>Расписание под твой ритм.</p><div className="dc-profile-line"><div><strong>Напоминание о паре</strong><span>За 5 минут до начала</span></div><button className="dc-button" aria-pressed={reminders} onClick={() => setReminders(value => !value)}>{reminders ? 'Включено' : 'Выключено'}</button></div><div className="dc-profile-line"><div><strong>Время колледжа</strong><span>На любом устройстве</span></div><strong>UTC+12</strong></div><div className="dc-profile-line"><div><strong>Тема</strong><span>Тёмная с фиолетовым акцентом</span></div><span className="dc-theme-dot"/></div></article>
      </section>}
      <footer className="dc-concept-note"><span>Локальная концепция</span><p>Демонстрационные данные. Изменения здесь не сохраняются в аккаунт.</p></footer>
    </main>
    {selected && <Dialog title="О занятии" onClose={() => setSelected(null)} wide><div className="dc-detail"><p className="dc-card-kicker">{formatDate(selected.date, { weekday: 'long', day: 'numeric', month: 'long' })}</p><h2>{selected.lesson.subject}</h2><p>{selected.lesson.teacher}</p><div className="dc-detail-grid"><div><span>Время · UTC+12</span><strong>{selected.lesson.start} — {selected.lesson.end}</strong></div><div><span>Аудитория</span><strong>{selected.lesson.room}</strong></div></div><h3>Посещаемость</h3><section className="dc-detail-attendance" aria-label="Личная отметка">{(['present', 'absent', 'cancelled'] as const).map(mark => <button key={mark} className={marks[keyFor(selected)] === mark ? 'is-selected' : ''} aria-pressed={marks[keyFor(selected)] === mark} onClick={() => setMarks(current => ({ ...current, [keyFor(selected)]: mark }))}>{markNames[mark]}</button>)}</section><label htmlFor="concept-note">Моя заметка</label><textarea id="concept-note" value={draft} placeholder="Что нужно запомнить к этой паре?" maxLength={2000} onChange={event => { setDraft(event.target.value); setSaved(false); }}/><button className="primary" onClick={() => { setNotes(current => ({ ...current, [keyFor(selected)]: draft })); setSaved(true); }}>{saved ? 'Заметка сохранена в концепции' : 'Сохранить заметку'}</button><p className="dc-detail-hint" role="status">{saved ? 'Заметка появится на карточке. Она хранится только до перезагрузки страницы.' : 'Можно попробовать кнопки: настоящие записи аккаунта не изменятся.'}</p></div></Dialog>}
  </div>;
}
