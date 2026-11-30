'use client';

import { ArrowRight } from 'lucide-react';
import type { Lesson, Schedule } from '@/domain/types';
import { addDays, dateKey, dayIndex, formatDate, weekStart } from '@/domain/dates';
import { LessonCard } from '@/components/lessons/lesson-card';
import { Empty, Loading } from '@/components/ui/states';

import { DayShareButton } from './day-share';

export type DaySnapshot = { date: string; data: Schedule | null; loading: boolean };

export function ScheduleDay({ date, data, loading, today, offline, now, onLesson, onNext,highlighted,nextLessonId,onShare }: DaySnapshot & {
  today: string;
  offline: boolean;
  now: number;
  onLesson: (lesson: Lesson) => void;
  onNext: (date: string) => void;
  highlighted?:string;
  nextLessonId?:string;
  onShare?: (date: string, schedule: Schedule) => void;
}) {
  const lessons = data?.lessons.filter(lesson => dateKey(lesson.startsAt) === date).sort((a, b) => a.startsAt - b.startsAt) || [];
  const active = lessons.filter(lesson => lesson.status !== 'cancelled');

  return <div className="day-content">
    <div className="day-heading">
      <div><h2>{date === today ? 'Сегодня' : formatDate(date, { weekday: 'long' })}</h2><p>{formatDate(date, { day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
      <div className="schedule-day-actions">{data?.published && onShare && <DayShareButton onClick={() => onShare(date, data)}/>}
      {active.length > 0 && <span className="day-count">{active.length} {active.length === 1 ? 'пара' : active.length < 5 ? 'пары' : 'пар'}</span>}</div>
    </div>
    {loading && !data ? <Loading text="Собираем ваш день…" /> : dayIndex(date) === 6 ?
      <Empty title={date === today ? 'Сегодня воскресенье — занятий нет' : 'В воскресенье занятий нет'} detail="Выдохните. Новая учебная неделя уже близко.">
        <button className="primary" onClick={() => onNext(addDays(weekStart(date), 7))}>К следующей неделе <ArrowRight size={18} /></button>
      </Empty> : !data ?
        <Empty title={offline ? 'Эта неделя ещё не сохранена' : 'Не удалось загрузить расписание'} detail={offline ? 'Подключитесь к сети и откройте нужную неделю.' : 'Проверьте подключение и повторите попытку.'} /> : !data.published ?
          <Empty title="Расписание на эту неделю ещё не опубликовано" detail="Проверьте позже. Опубликованные изменения появятся автоматически." /> : lessons.length === 0 ?
            <Empty title="На этот день пар нет" detail="Можно заняться своими планами." /> :
            <div className="lessons-list">{lessons.map((lesson, index) => <LessonCard key={lesson.id} lesson={lesson} index={index} now={now} nearest={nextLessonId === lesson.id} highlighted={highlighted===lesson.id} onClick={() => onLesson(lesson)} />)}</div>}
    {lessons.length > 0 && <p className="schedule-footnote"><span />Расписание обновляется автоматически</p>}
  </div>;
}
