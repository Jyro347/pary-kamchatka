'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { DraftItem, Group, Lesson, PdfSourceCell } from '@/domain/types';
import { clock, dateKey, formatDate } from '@/domain/dates';
import './pdf-draft-review.css';

type ReviewProps = {
  items: DraftItem[];
  groups: Group[];
  file: File | null;
  disabled: boolean;
  describeChange: (item: DraftItem) => string;
  onConfirm: (id: string, checked: boolean) => void;
};

function PdfCellImage({ file, cell }: { file: File; cell: PdfSourceCell }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const { page: pageNumber, bounds: { x0, x1, y0, y1 } } = cell;

  useEffect(() => {
    const output = canvas.current;
    if (!output) return;
    let closed = false;
    let cancelRender: (() => void) | undefined;

    async function draw(target: HTMLCanvasElement) {
      const [{ getDocumentProxy }, buffer] = await Promise.all([import('unpdf'), file.arrayBuffer()]);
      if (closed) return;
      const pdf = await getDocumentProxy(new Uint8Array(buffer), { maxImageSize: 5_000_000, verbosity: 0 });
      try {
        if (closed) return;
        const page = await pdf.getPage(pageNumber);
        if (closed) return;

        const pageSize = page.getViewport({ scale: 1 });
        const left = Math.max(0, x0 - 2), top = Math.max(0, y0 - 2);
        const width = Math.min(pageSize.width, x1 + 2) - left;
        const height = Math.min(pageSize.height, y1 + 2) - top;
        if (width <= 0 || height <= 0) throw new Error('Invalid PDF cell bounds');
        const scale = Math.min(3, 1050 / width, 420 / height);
        target.width = Math.ceil(width * scale);
        target.height = Math.ceil(height * scale);
        const task = page.render({
          canvas: target,
          viewport: page.getViewport({ scale }),
          transform: [1, 0, 0, 1, -left * scale, -top * scale],
          background: '#fff',
        });
        cancelRender = () => task.cancel();
        await task.promise;
        if (!closed) setStatus('ready');
      } finally {
        cancelRender = undefined;
        await pdf.loadingTask.destroy();
      }
    }

    void draw(output).catch(() => { if (!closed) setStatus('error'); });
    return () => { closed = true; cancelRender?.(); };
  }, [file, pageNumber, x0, x1, y0, y1]);

  return <>
    {status === 'loading' && <p role="status">Открываем фрагмент PDF…</p>}
    {status === 'error' && <p role="status">Изображение недоступно. Ниже — текст из PDF.</p>}
    <canvas ref={canvas} hidden={status !== 'ready'} aria-hidden="true" />
  </>;
}

function LessonSnapshot({ title, lesson, empty }: { title: string; lesson: Lesson | null; empty: string }) {
  return <section className="pdf-review-panel">
    <h4>{title}</h4>
    {lesson ? <>
      <strong>{lesson.subject}</strong>
      <p>{formatDate(dateKey(lesson.startsAt))} · {clock(lesson.startsAt)}–{clock(lesson.endsAt)}</p>
      <p>{lesson.teacher || 'Преподаватель не указан'}</p>
      <p>{lesson.deliveryMode === 'remote' ? 'Дистант' : lesson.room ? `Ауд. ${lesson.room}` : 'Аудитория не указана'}</p>
      {lesson.status === 'cancelled' && <p>Отменено</p>}
    </> : <p>{empty}</p>}
  </section>;
}

export function PdfDraftReview({ items, groups, file, disabled, describeChange, onConfirm }: ReviewProps) {
  const [opened, setOpened] = useState<string | null>(null);
  const currentBySlot = new Map(items.filter(item => item.kind !== 'removed').map(item => [
    `${item.groupId}:${item.after.startsAt}`, item.after,
  ]));

  return <div className="pdf-draft-review">
    {items.filter(item => item.requiresReview).map(item => {
      const expanded = opened === item.id;
      const group = groups.find(group => group.id === item.groupId)?.name ?? item.groupId;
      const cell = item.pdfCell;
      const removed = item.kind === 'removed';
      const after = removed ? currentBySlot.get(`${item.groupId}:${item.after.startsAt}`) ?? null : item.after;
      return <article key={item.id} className="pdf-review-item">
        <div className="pdf-review-row">
          <button type="button" className="pdf-review-toggle" aria-expanded={expanded} aria-controls={`pdf-review-${item.id}`}
            onClick={() => setOpened(expanded ? null : item.id)}>
            <span>
              <strong>{item.after.subject} · {group}</strong>
              <span>{formatDate(dateKey(item.after.startsAt))} · {clock(item.after.startsAt)}–{clock(item.after.endsAt)}</span>
              <span>{item.reviewReason || describeChange(item)}</span>
            </span>
            <ChevronDown size={17} aria-hidden="true" />
          </button>
          <label className="pdf-review-confirm">
            <input type="checkbox" checked={item.confirmed} disabled={disabled}
              onChange={event => onConfirm(item.id, event.target.checked)}
              aria-label={`Подтвердить: ${item.after.subject}, ${group}, ${formatDate(dateKey(item.after.startsAt))}, ${clock(item.after.startsAt)}`} />
            <span>{item.confirmed ? 'Проверено' : 'Подтвердить'}</span>
          </label>
        </div>
        <div id={`pdf-review-${item.id}`} hidden={!expanded}>
          {expanded && <div className="pdf-review-comparison">
            <section className="pdf-review-panel pdf-review-source">
              <h4>Ячейка в PDF</h4>
              {cell ? <>
                <p>Стр. {cell.page} · пара {cell.slot}{cell.weekType === 'upper' ? ' · верхняя половина' : cell.weekType === 'lower' ? ' · нижняя половина' : ''}</p>
                {file && <PdfCellImage file={file} cell={cell} key={`${item.id}:${cell.page}`} />}
                {cell.lines.length > 0 ? <p className="pdf-review-source-text">{cell.lines.join('\n')}</p> : <p>Пустая ячейка</p>}
              </> : <p>Для этого пункта ячейка PDF недоступна.</p>}
            </section>
            <LessonSnapshot title="Было в расписании" lesson={item.before} empty="Этой записи раньше не было." />
            <LessonSnapshot title="После импорта" lesson={after} empty="Эта запись будет убрана из недели." />
          </div>}
        </div>
      </article>;
    })}
  </div>;
}
