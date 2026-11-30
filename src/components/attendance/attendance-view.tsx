'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Check, X, BarChart3 } from 'lucide-react';
import type { AttendanceReport, Group } from '@/domain/types';
import { monthKey, shiftMonth, formatDate, dateKey, clock } from '@/domain/dates';
import { transitionUI } from '@/lib/ui/transition';
import { api, errorMessage } from '@/lib/api/client';
import { MotionSwap } from '@/components/ui/motion-swap';
import { Loading, ErrorState, Empty } from '@/components/ui/states';

export function AttendanceView({ group, activation }: { group: Group; activation: number }) {
  const [month, setMonth] = useState(() => monthKey());
  const [direction, setDirection] = useState(1);
  const [report, setReport] = useState<AttendanceReport | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);
  const load = useCallback(() => {
    const id = ++request.current;
    return api.report(month).then(next => {
      if (id === request.current) {
        setError('');
        setReport(next);
      }
    }).catch(err => {
      if (id === request.current) setError(errorMessage(err));
    });
  }, [month]);
  useEffect(() => {
    const counter = request;
    void load();
    return () => { counter.current++; };
  }, [load, activation]);

  function changeMonth(delta: number) {
    transitionUI(() => {
      request.current++;
      setReport(null);
      setError('');
      setDirection(delta);
      setMonth(current => shiftMonth(current, delta));
    }, { kind: 'local' });
  }

  return <section>
    <header className="screen-header">
      <div><span className="eyebrow">ТВОЙ ЛИЧНЫЙ ПРОГРЕСС</span><h1>Посещаемость</h1></div>
      <span className="header-icon"><BarChart3 size={25} /></span>
    </header>
    <p className="screen-intro">Группа {group.name} · ваши ручные отметки</p>
    <div className="month-toolbar">
      <button className="icon-button" aria-label="Предыдущий месяц" onClick={() => changeMonth(-1)}><ChevronLeft size={20} /></button>
      <h2>{formatDate(month + '-01', { month: 'long', year: 'numeric' })}</h2>
      <button className="icon-button" aria-label="Следующий месяц" onClick={() => changeMonth(1)}><ChevronRight size={20} /></button>
    </div>
    <MotionSwap motionKey={month} direction={direction}>
      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {!report && !error ? <Loading /> : report ? <>
        <div className="attendance-overview">
          <div className="attendance-ring" style={{ '--progress': `${report.percent || 0}%` } as React.CSSProperties}>
            <div><strong>{report.percent === null ? '—' : report.percent + '%'}</strong><span>{report.percent === null ? 'Нет данных' : 'посещаемость'}</span></div>
          </div>
          <div className="attendance-numbers">
            <div><span className="stat-icon stat-present"><Check size={16} /></span><strong>{report.present}</strong><small>Посещено</small></div>
            <div><span className="stat-icon stat-absent"><X size={16} /></span><strong>{report.absent}</strong><small>Пропущено</small></div>
          </div>
        </div>
        <div className="section-caption"><h2>Отмеченные занятия</h2><span>{report.lessons.length}</span></div>
        {report.lessons.length ? <div className="marked-list">{report.lessons.map(lesson => <article key={lesson.id}>
          <span className={`stat-icon ${lesson.attendance === 'present' ? 'stat-present' : 'stat-absent'}`}>{lesson.attendance === 'present' ? <Check size={18} /> : <X size={18} />}</span>
          <div><h3>{lesson.subject}</h3><p>{formatDate(dateKey(lesson.startsAt))} · {clock(lesson.startsAt)}</p></div>
          <small>{lesson.attendance === 'present' ? 'Был' : 'Не был'}</small>
        </article>)}</div> : <Empty title="Пока нет отметок" detail="После начала пары откройте её в расписании и отметьте посещение." />}
        <p className="helper attendance-disclaimer">Это личная статистика, а не официальный журнал колледжа. Неотмеченные и отменённые пары не учитываются.</p>
      </> : null}
    </MotionSwap>
  </section>;
}
