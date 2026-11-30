'use client';

import { ArrowRight, CalendarClock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { dateKey, formatDate } from '@/domain/dates';
import { changeDescription } from '@/domain/schedule-changes';
import type { Change, PublicationSummary } from '@/domain/types';
import { Dialog } from '@/components/ui/dialog';

function readShownPublications(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}

export function PublicationSummaryButton({ count, onOpen, publicationId, storageKey }: {
  count: number; onOpen: () => void; publicationId: string; storageKey: string;
}) {
  const [visible] = useState(() => !readShownPublications(storageKey).includes(publicationId));
  useEffect(() => {
    if (!visible) return;
    const shown = readShownPublications(storageKey);
    if (shown.includes(publicationId)) return;
    try { localStorage.setItem(storageKey, JSON.stringify([...shown, publicationId])); } catch { /* Storage can be disabled. */ }
  }, [publicationId, storageKey, visible]);

  if (!visible) return null;
  return <button type="button" className="publication-summary-button" onClick={onOpen}>
    <CalendarClock size={19}/><span>Что изменилось <small>{count}</small></span><ArrowRight size={16}/>
  </button>;
}

export function PublicationSummaryDialog({ summary, group, onClose, onChange }: {
  summary: PublicationSummary; group: string; onClose: () => void; onChange: (change: Change) => void;
}) {
  return <Dialog title="Что изменилось" onClose={onClose}>
    <p className="dialog-subtitle">{group} · Последняя публикация на выбранную неделю</p>
    <div className="publication-summary-list">{summary.changes.map(change => {
      const time = change.after.startsAt ?? change.before?.startsAt;
      return <button key={change.id} type="button" onClick={() => onChange(change)}>
        <span><small>{time !== undefined ? formatDate(dateKey(time), { weekday: 'short', day: 'numeric', month: 'short' }) : ''}</small><strong>{change.subject}</strong><span>{changeDescription(change)}</span></span><ArrowRight size={16}/>
      </button>;
    })}</div>
  </Dialog>;
}
