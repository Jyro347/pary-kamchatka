'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { Download, Share2 } from 'lucide-react';
import { clock, formatDate } from '@/domain/dates';
import type { Lesson } from '@/domain/types';
import { Dialog } from '@/components/ui/dialog';

export type SharedDay = { date: string; group: string; lessons: Lesson[] };
type ShareImage = { url: string; file: File; width: number; height: number };

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const joined = line ? `${line} ${word}` : word;
    if (ctx.measureText(joined).width <= width) { line = joined; continue; }
    if (line) lines.push(line);
    line = '';
    for (const letter of word) {
      if (ctx.measureText(line + letter).width > width) { lines.push(line); line = ''; }
      line += letter;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function renderDayImage(day: SharedDay) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  const theme = getComputedStyle(document.documentElement);
  const color = (token: string, fallback: string) => theme.getPropertyValue(token).trim() || fallback;
  const ink = color('--ui-text', '#f9f4ff');
  const muted = color('--ui-muted', '#a99db7');
  const accent = color('--ui-accent-text', '#c9b6ff');
  const width = 640;
  const titleFont = 'bold 25px system-ui, sans-serif';
  ctx.font = titleFont;
  const rows = day.lessons.filter(lesson => lesson.status !== 'cancelled')
    .sort((a, b) => a.startsAt - b.startsAt)
    .map(lesson => ({ lesson, lines: wrap(ctx, lesson.subject, 438) }));
  const height = 180 + (rows.length ? rows.reduce((sum, row) => sum + 62 + row.lines.length * 30, 0) : 64);
  canvas.width = width * 2;
  canvas.height = height * 2;
  ctx.scale(2, 2);
  const draw = (text: string, x: number, y: number, font: string, color: string) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };
  ctx.fillStyle = color('--ui-canvas', '#141119');
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = color('--ui-accent', '#b9a4ff');
  ctx.fillRect(0, 0, width, 6);
  draw(`ПАРЫ  /  ${day.group}`, 30, 45, 'bold 19px system-ui', accent);
  draw(formatDate(day.date, { weekday: 'long', day: 'numeric', month: 'long' }), 30, 93, 'bold 34px system-ui', ink);
  let y = 120;
  for (const { lesson, lines } of rows) {
    ctx.fillStyle = color('--ui-divider', '#383042');
    ctx.fillRect(30, y, 580, 1);
    draw(clock(lesson.startsAt), 30, y + 37, titleFont, color('--ui-accent-text', '#d3c0ff'));
    draw(clock(lesson.endsAt), 30, y + 64, '18px system-ui', muted);
    lines.forEach((line, index) => draw(line, 170, y + 37 + index * 30, titleFont, ink));
    const location = lesson.deliveryMode === 'remote' ? 'Дистанционно' : lesson.room ? `Ауд. ${lesson.room}` : 'Кабинет уточняется';
    ctx.save();
    ctx.beginPath(); ctx.rect(170, y, 440, 62 + lines.length * 30); ctx.clip();
    draw(location, 170, y + 36 + lines.length * 30, '19px system-ui', color('--ui-muted', '#bbb0c7'));
    ctx.restore();
    y += 62 + lines.length * 30;
  }
  if (!rows.length) draw('На этот день пар нет', 30, y + 35, titleFont, ink);
  draw('pary-kamchatka.vercel.app  ·  UTC+12', 30, height - 23, '16px system-ui', muted);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('PNG unavailable')), 'image/png'));
  return { file: new File([blob], `pary-${day.date}.png`, { type: 'image/png' }), width, height };
}

export function DayShareButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="icon-button day-share-button" aria-label="Поделиться днём" title="Поделиться днём" onClick={onClick}><Share2 size={17}/></button>;
}

export function DayShareDialog({ day, onClose }: { day: SharedDay; onClose: () => void }) {
  const [image, setImage] = useState<ShareImage>();
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    renderDayImage(day).then(result => {
      if (!active) return;
      url = URL.createObjectURL(result.file);
      setImage({ ...result, url });
    }).catch(() => { if (active) setMessage('Не удалось создать картинку. Попробуйте открыть предпросмотр ещё раз.'); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [day]);

  async function share() {
    if (!image) return;
    const payload = { files: [image.file] };
    try {
      if (navigator.canShare?.(payload)) await navigator.share(payload);
      else setMessage('В этом браузере картинку можно скачать и прикрепить к сообщению.');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setMessage('Не удалось открыть меню. Картинку можно скачать.');
    }
  }

  return <Dialog title="Поделиться днём" onClose={onClose}>
    <p className="dialog-subtitle">Компактная картинка для чата</p>
    {image && <Image className="day-share-preview" src={image.url} width={image.width} height={image.height} alt={`Расписание группы ${day.group} на ${formatDate(day.date)}`} unoptimized/>}
    {!image && !message && <p role="status">Готовим картинку…</p>}
    {message && <p className="dialog-subtitle" role="status">{message}</p>}
    {image && <div className="day-share-actions"><button className="primary" onClick={() => void share()}><Share2 size={17}/> Поделиться</button><a className="secondary" href={image.url} download={image.file.name}><Download size={17}/> Скачать</a></div>}
  </Dialog>;
}
