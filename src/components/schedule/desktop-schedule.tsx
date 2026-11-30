'use client';

import { useState,type ReactNode } from 'react';
import { ArrowRight, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Clock3, History, MapPin, Monitor, NotebookPen, UserRound, WifiOff } from 'lucide-react';
import type { AttendanceMark, Group, Lesson, Schedule } from '@/domain/types';
import { addDays, clock, dateKey, dayIndex, formatDate, weekStart } from '@/domain/dates';
import { errorMessage } from '@/lib/api/client';
import { GroupPicker } from '@/components/ui/group-picker';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { adjacentStudyDay, SwipeDays } from './swipe-days';

import { DayShareButton } from './day-share';

type DayData = { data: Schedule | null; loading: boolean };
type DesktopScheduleProps = {
  group: Group;
  groups?: Group[];
  data: Schedule | null;
  date: string;
  now: number;
  loading: boolean;
  offline: boolean;
  error: string;
  savedAt: number | null;
  scheduleForDate: (date: string) => DayData;
  onDate: (date: string) => void;
  onMoveWeek: (delta: number) => void;
  onLesson: (lesson: Lesson) => void;
  onGroup: () => void;
  onGroupChange?: (id: string) => Promise<void>;
  onHistory: () => void;
  onRetry: () => void;
  notices?:ReactNode;
  refreshControl?:ReactNode;
  summaryControl?: ReactNode;
  onShare?: (date: string, schedule: Schedule) => void;
  nextLessonId?:string;
  highlighted?:string;
};

const marks: Record<AttendanceMark, string> = { present: 'Был', absent: 'Не был', cancelled: 'Отменили' };
const lessonsFor = (data: Schedule | null, date: string) => data?.lessons.filter(lesson => dateKey(lesson.startsAt) === date).sort((a, b) => a.startsAt - b.startsAt) ?? [];
const activeLessons = (lessons: Lesson[]) => lessons.filter(lesson => lesson.status === 'scheduled');
const countLabel = (count: number) => `${count} ${count % 10 === 1 && count % 100 !== 11 ? 'пара' : count % 10 > 1 && count % 10 < 5 && (count % 100 < 12 || count % 100 > 14) ? 'пары' : 'пар'}`;
const durationLabel = (minutes: number) => minutes >= 60 ? `${Math.floor(minutes / 60)} ч${minutes % 60 ? ` ${minutes % 60} мин` : ''}` : `${minutes} мин`;

export function DesktopSchedule({ group, groups = [], data, date, now, loading, offline, error, savedAt, scheduleForDate, onDate, onMoveWeek, onLesson, onGroup, onGroupChange, onHistory, onRetry,notices,refreshControl,summaryControl,onShare,nextLessonId,highlighted }: DesktopScheduleProps) {
  const [view, setView] = useState<'day' | 'week'>('day');
  const [changingGroup, setChangingGroup] = useState(false);
  const [groupError, setGroupError] = useState('');
  const week = weekStart(date);
  const today = dateKey(now);
  const lessons = lessonsFor(data, date);
  const active = activeLessons(lessons);
  const current = active.find(lesson => lesson.startsAt <= now && now < lesson.endsAt);
  const next = active.find(lesson => lesson.startsAt > now);
  const focusLesson = current ?? next;
  const finished = active.filter(lesson => lesson.endsAt <= now).length;
  const studyMinutes = active.reduce((sum, lesson) => sum + Math.round((lesson.endsAt - lesson.startsAt) / 60000), 0);
  const total = data ? activeLessons(data.lessons).length : null;
  const available = Boolean(data?.published);
  const weekType = data?.source?.weekType === 'upper' ? 'Верхняя неделя' : data?.source?.weekType === 'lower' ? 'Нижняя неделя' : data?.published ? `Опубликованное расписание · версия ${data.version}` : loading ? 'Обновляем расписание…' : 'Расписание готовится';

  async function changeGroup(id: string) {
    if (!onGroupChange || changingGroup || id === group.id) return;
    setChangingGroup(true);
    setGroupError('');
    try { await onGroupChange(id); }
    catch (failure) { setGroupError(errorMessage(failure)); }
    finally { setChangingGroup(false); }
  }

  function renderDay(day: string) {
    const snapshot = scheduleForDate(day);
    const daySchedule = snapshot.data;
    const rows = lessonsFor(daySchedule, day);
    const scheduled = activeLessons(rows);
    return <div className="dc-day-list">
      <header className="dc-day-heading"><div><h2>{day === today ? 'Сегодня' : formatDate(day, { weekday: 'long' })}</h2><p>{formatDate(day, { day: 'numeric', month: 'long', year: 'numeric' })}</p></div><div className="schedule-day-actions">{daySchedule?.published && onShare && <DayShareButton onClick={() => onShare(day, daySchedule)}/>}
      {daySchedule?.published && <span className="dc-count">{countLabel(scheduled.length)}</span>}</div></header>
      {snapshot.loading && !snapshot.data ? <Loading text="Собираем ваш день…" /> : dayIndex(day) === 6 ? <Empty title="В воскресенье занятий нет" detail="Новая учебная неделя уже близко."><button className="dc-button" onClick={() => onDate(addDays(weekStart(day), 7))}>К следующей неделе <ArrowRight size={16}/></button></Empty> : !snapshot.data ? <Empty title={offline ? 'Эта неделя ещё не сохранена' : 'Не удалось загрузить расписание'} detail={offline ? 'Подключитесь к сети и откройте нужную неделю.' : 'Проверьте подключение и повторите попытку.'}/> : !snapshot.data.published ? <Empty title="Расписание на эту неделю ещё не опубликовано" detail="Опубликованные изменения появятся автоматически."/> : rows.length === 0 ? <div className="dc-empty"><CalendarDays size={32}/><h3>День для своих планов</h3><p>На этот день пар нет.</p><button className="dc-button" onClick={() => onDate(adjacentStudyDay(day, 1))}>Следующий день <ArrowRight size={16}/></button></div> : <div className="dc-lessons">{rows.map((lesson, index) => {
        const cancelled = lesson.status === 'cancelled';
        const live = !cancelled && lesson.startsAt <= now && now < lesson.endsAt;
        const isNext = nextLessonId === lesson.id;
        const previous = scheduled.filter(row => row.startsAt < lesson.startsAt).at(-1);
        const gap = !cancelled && previous ? Math.round((lesson.startsAt - previous.endsAt) / 60000) : 0;
        const changed = lesson.changes?.some(change => change.kind !== 'added');
        return <div key={lesson.id}>
          {gap >= 30 && <div className="dc-break"><Clock3 size={14}/><span>Большой перерыв</span><small>{durationLabel(gap)}</small></div>}
          <button data-lesson-id={lesson.id} className={`dc-lesson ${highlighted===lesson.id?'is-notified':''}`} data-day-swipe-card data-active={live || isNext || undefined} data-cancelled={cancelled || undefined} onClick={() => onLesson(lesson)}>
            <div className="dc-lesson-time"><span>ПАРА {lesson.slot ?? index + 1}</span><strong>{clock(lesson.startsAt)}</strong><small>{clock(lesson.endsAt)}</small></div>
            <div className="dc-lesson-body"><h3>{lesson.subject}</h3><div className="lesson-labels">{cancelled ? <span className="badge badge-cancelled">ОТМЕНЕНО</span> : <>{live && <span className="badge badge-live">Сейчас</span>}{isNext && !live && <span className="badge badge-live">Следующая</span>}{changed && <span className="badge badge-changed">ИЗМЕНЕНО</span>}{lesson.lessonType && <span className="lesson-type">{lesson.lessonType}</span>}</>}</div><div className="dc-lesson-meta"><span><UserRound size={14}/>{lesson.teacher}</span>{lesson.deliveryMode === 'remote' ? <span><Monitor size={14}/>Дистанционно</span> : lesson.room && <span><MapPin size={14}/>Ауд. {lesson.room}</span>}</div></div>
            <div className="dc-lesson-tail">{lesson.attendance ? <span className="dc-pill">{marks[lesson.attendance]}</span> : null}{lesson.note && <NotebookPen size={16} aria-label="Есть заметка"/>}<ArrowUpRight size={18}/></div>
          </button>
        </div>;
      })}</div>}
      {rows.length > 0 && <p className="dc-footnote"><span/>Расписание автоматически обновляется после публикации</p>}
    </div>;
  }

  return <div className="desktop-only desktop-schedule">
    <section className="dc-toolbar" aria-label="Управление расписанием">
      <div className="dc-week-controls"><button className="dc-button" aria-label="Предыдущая неделя" onClick={() => onMoveWeek(-1)}><ChevronLeft size={18}/></button><div><strong>{formatDate(week)} — {formatDate(addDays(week, 5))}</strong><small>{weekType}</small></div><button className="dc-button" aria-label="Следующая неделя" onClick={() => onMoveWeek(1)}><ChevronRight size={18}/></button></div>
      <div className="dc-tools"><button className="dc-button" onClick={() => onDate(today)}>Сегодня</button><div className="dc-view-switch" role="group" aria-label="Вид расписания"><button className={view === 'day' ? 'is-active' : ''} aria-pressed={view === 'day'} onClick={() => setView('day')}>День</button><button className={view === 'week' ? 'is-active' : ''} aria-pressed={view === 'week'} onClick={() => setView('week')}>Неделя</button></div>{refreshControl}<button className="dc-button history-button" aria-label="История изменений" disabled={offline} onClick={onHistory}><History size={18}/>{Boolean(data?.unread) && <i className="unread-dot"/>}</button>{onGroupChange && groups.length > 0 ? <GroupPicker groups={groups} value={group.id} onChange={id => void changeGroup(id)} disabled={offline || changingGroup}/> : <button className="dc-button" onClick={onGroup} disabled={offline}><UserRound size={16}/>Группа {group.name}</button>}</div>
    </section>
    {changingGroup && <p className="dc-footnote" role="status">Меняем учебную группу…</p>}
    {groupError && <ErrorState message={groupError}/>}
    {notices}
    {data?.source?.mode === 'carryover' && <div className="schedule-source" title={data.source.fileName || undefined}><p><b>По последнему расписанию</b><small>Новый PDF на эту неделю ещё не загружен. Источник — неделя с {formatDate(data.source.sourceWeekStart)}.</small></p></div>}
    {offline && <div className="offline-banner" role="status"><WifiOff size={16}/><span>Офлайн · только просмотр{savedAt !== null && <small>Обновлено {formatDate(dateKey(savedAt))}, {clock(savedAt)}</small>}</span></div>}
    {error && <ErrorState message={error} onRetry={onRetry}/>}
    {view === 'week' && summaryControl}
    {view === 'day' ? <>
      <section className="dc-days" aria-label="Дни учебной недели">{Array.from({ length: 6 }, (_, index) => { const day = addDays(week, index); const count = activeLessons(lessonsFor(data, day)).length; return <button key={day} className={`dc-day ${day === date ? 'is-selected' : ''} ${day === today ? 'is-today' : ''}`} aria-pressed={day === date} aria-label={formatDate(day, { weekday: 'long', day: 'numeric', month: 'long' })} onClick={() => onDate(day)}><span>{formatDate(day, { weekday: 'short' })}</span><strong>{Number(day.slice(-2))}</strong><small>{!available ? loading ? '…' : '—' : count ? countLabel(count) : 'Свободно'}</small><i/></button>; })}</section>
      {summaryControl}
      <section className="dc-schedule-layout"><SwipeDays date={date} renderDay={renderDay} onNavigate={onDate}/><aside className="dc-insights" aria-label="Информация об учебном дне">
        <article className="dc-overview"><h3>Твой день</h3><div className="dc-overview-number"><strong>{available ? active.length : '—'}</strong><small>пар в расписании</small></div><div className="dc-progress" role="progressbar" aria-label="Завершённые пары" aria-valuemin={0} aria-valuemax={active.length || 1} aria-valuenow={finished}><div style={{ width: `${active.length ? finished / active.length * 100 : 0}%` }}/></div><div className="dc-facts"><div><span>Учебное время</span><strong>{available ? durationLabel(studyMinutes) : '—'}</strong></div><div><span>Окончание занятий</span><strong>{active.length ? clock(active.at(-1)!.endsAt) : '—'}</strong></div><div><span>За неделю</span><strong>{available && total !== null ? countLabel(total) : '—'}</strong></div></div></article>
        <article className="dc-note"><NotebookPen size={20}/><h3>Место для важного</h3><p>{offline ? 'В карточке есть время, преподаватель и аудитория. Заметки и отметки доступны с сетью.' : 'Открой пару, чтобы оставить заметку или отметить посещение.'}</p><button className="dc-button" disabled={!lessons.length} onClick={() => onLesson(focusLesson ?? lessons[0])}>Открыть пару <ArrowRight size={16}/></button></article>
      </aside></section>
    </> : loading && !data ? <Loading text="Загружаем учебную неделю…"/> : !available ? <Empty title={offline && !data ? 'Эта неделя ещё не сохранена' : 'Расписание на эту неделю ещё не опубликовано'} detail={offline ? 'Подключитесь к сети и откройте нужную неделю.' : 'Опубликованные изменения появятся автоматически.'}/> : <section className="dc-week-grid" aria-label="Обзор недели">{Array.from({ length: 6 }, (_, index) => { const day = addDays(week, index); const rows = lessonsFor(data, day); return <button key={day} className={`dc-week-card ${day === today ? 'is-today' : ''}`} onClick={() => { onDate(day); setView('day'); }}><header><h3>{formatDate(day, { weekday: 'long' })}</h3><span>{Number(day.slice(-2))}</span></header><div className="dc-week-mini">{rows.map(lesson => <div key={lesson.id} data-cancelled={lesson.status === 'cancelled' || undefined}><time>{clock(lesson.startsAt)}</time><strong>{lesson.subject}</strong><small>{lesson.status === 'cancelled' ? 'Отменено' : lesson.deliveryMode === 'remote' ? 'Дистанционно' : lesson.room ? `Ауд. ${lesson.room}` : 'Аудитория не указана'}</small></div>)}{rows.length === 0 && <p>Пар нет — свободный день</p>}</div></button>; })}</section>}
  </div>;
}
