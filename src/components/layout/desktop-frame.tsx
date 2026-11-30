'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarDays, ChartNoAxesColumnIncreasing, UserRound } from 'lucide-react';
import type { Group, Profile } from '@/domain/types';
import { clock, dateKey, formatDate } from '@/domain/dates';

export type StudentTab = 'schedule' | 'attendance' | 'profile';
export const studentNavigation = [
  { id: 'schedule', label: 'Расписание', icon: CalendarDays },
  { id: 'attendance', label: 'Посещаемость', icon: ChartNoAxesColumnIncreasing },
  { id: 'profile', label: 'Профиль', icon: UserRound },
] as const;

export function DesktopRail({ user, group, tab, offline, onTab }: {
  user: Profile | null; group: Group; tab: StudentTab; offline: boolean; onTab: (tab: StudentTab) => void;
}) {
  return <aside className="desktop-only dc-rail">
    <div className="dc-brand"><span className="dc-logo">п</span><div><strong>Пары</strong><small>Твой IT-колледж</small></div></div>
    <p className="dc-rail-caption">Всё под рукой</p>
    <nav className="dc-nav" aria-label="Основная навигация на компьютере">{studentNavigation.map(({ id, label, icon: Icon }) =>
      <button key={id} className={tab === id ? 'is-active' : ''} aria-current={tab === id ? 'page' : undefined} disabled={offline && id !== 'schedule'} onClick={() => onTab(id)}><Icon size={19}/><span>{label}</span></button>
    )}</nav>
    <div className="dc-rail-bottom">
      <div className="dc-local"><span/><strong>{offline ? 'Офлайн · только просмотр' : 'Камчатское время'}</strong><small>UTC+12 · без перевода часов</small></div>
      <button className="dc-account" disabled={offline} onClick={() => onTab('profile')} aria-label="Открыть мой профиль">
        <span className="dc-avatar">{user?.login.slice(0, 1).toUpperCase() ?? 'п'}</span><div><strong>{user?.login ?? 'Сохранённое расписание'}</strong><small>{user?.role === 'admin' ? 'Администратор' : 'Студент'} · {group.name}</small></div><ArrowUpRight size={16}/>
      </button>
    </div>
  </aside>;
}

const headings = {
  schedule: { title: 'Расписание', description: 'Твоя учебная неделя, без лишней суеты.' },
  attendance: { title: 'Посещаемость', description: 'Твои отметки и итоги учебного месяца.' },
  profile: { title: 'Мой профиль', description: 'Группа, настройки и всё важное об аккаунте.' },
};

export function DesktopHeading({ tab, group }: { tab: StudentTab; group: Group }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  const heading = headings[tab];
  return <header className="desktop-only dc-topbar">
    <div><span className="dc-breadcrumb">IT-колледж <span>/</span> Группа {group.name}</span><h1>{heading.title}</h1><p>{heading.description}</p></div>
    <div className="dc-clock" aria-label="Камчатское время UTC+12"><strong>{clock(now)}</strong><small>{formatDate(dateKey(now))} · UTC+12</small></div>
  </header>;
}
