'use client';

import { useEffect, useState } from 'react';
import { Cat, FileCheck2, Palette, Sparkles, X } from 'lucide-react';
import './update-announcement.css';

export function UpdateAnnouncement({ userId, isAdmin = false, onSchedule }: { userId: string; isAdmin?: boolean; onSchedule: () => void }) {
  const [visibleFor, setVisibleFor] = useState<string | null>(null);
  const key = `pary:update:cat-and-design:v1:${userId}`;
  useEffect(() => {
    let stopped = false, requested = false;
    function seen() { try { return localStorage.getItem(key) === 'seen'; } catch { return false; } }
    function showWhenReady() {
      if (stopped || !requested || document.visibilityState !== 'visible' || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      setVisibleFor(key); requested = false;
    }
    const timer = window.setTimeout(() => { if (!seen()) { requested = true; showWhenReady(); } }, 4_000);
    const reopen = () => { requested = true; showWhenReady(); };
    const observer = new MutationObserver(showWhenReady);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('pary-show-update', reopen);
    document.addEventListener('visibilitychange', showWhenReady);
    return () => { stopped = true; window.clearTimeout(timer); observer?.disconnect(); window.removeEventListener('pary-show-update', reopen); document.removeEventListener('visibilitychange', showWhenReady); };
  }, [key]);
  function dismiss() { try { localStorage.setItem(key, 'seen'); } catch { /* Dismiss still works without browser storage. */ } setVisibleFor(null); }
  function openNext() { dismiss(); onSchedule(); }
  if (visibleFor !== key) return null;
  return <aside className={`update-announcement ${isAdmin ? 'update-announcement-admin' : ''}`} aria-label="Что нового в приложении">
    <div className="update-announcement-glow" aria-hidden="true"/>
    <button className="update-announcement-close" type="button" aria-label="Закрыть сообщение об обновлении" onClick={dismiss}><X size={18}/></button>
    <div className="update-announcement-caption"><span><Sparkles size={21}/></span><b>ОБНОВЛЕНИЕ «ПАР»</b></div>
    <h2>Кот, новый дизайн и расписание</h2>
    <ul className="update-announcement-list">
      <li><span><Cat size={16} aria-hidden="true"/></span><div><strong>Твой кот-помощник</strong><p>Подскажет следующую пару, посчитает пары за месяц и расскажет об изменениях. Отмечай посещение, получай корм и выращивай кота.</p></div></li>
      <li><span><Palette size={16} aria-hidden="true"/></span><div><strong>Оформление под тебя</strong><p>Выбирай классику или фиолетовое стекло, меняй форму углов.</p></div></li>
      <li><span><FileCheck2 size={16} aria-hidden="true"/></span><div><strong>Сверка расписания</strong><p>В админке исходную ячейку PDF можно сравнить со старой и новой записью. История и кнопка «Поделиться днём» доступны в расписании.</p></div></li>
    </ul>
    <div className="update-announcement-actions">
      <button className="primary" type="button" onClick={openNext}>К расписанию</button>
      <button className="update-announcement-later" type="button" onClick={dismiss}>Понятно</button>
    </div>
  </aside>;
}
