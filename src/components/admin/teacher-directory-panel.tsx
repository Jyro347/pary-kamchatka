'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BookUser, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { AdminTeacherCatalog, TeacherDirectoryEntry } from '@/domain/teachers';
import { Dialog, DialogCloseButton } from '@/components/ui/dialog';
import { ErrorState, Loading } from '@/components/ui/states';
import { errorMessage } from '@/lib/api/client';
import { saveTeacherCatalog } from '@/lib/teacher-directory';
import './teacher-directory-panel.css';

async function request(method = 'GET', body?: unknown, signal?: AbortSignal): Promise<AdminTeacherCatalog> {
  const response = await fetch('/api/admin/teachers', { method, signal, credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось сохранить справочник.');
  return data;
}
type Editing = { entry?: TeacherDirectoryEntry; fullName: string; aliases: string };

export function TeacherDirectoryPanel({ onSaved }: { onSaved?: () => void }) {
  const [catalog, setCatalog] = useState<AdminTeacherCatalog | null>(null);
  const [error, setError] = useState(''), [formError, setFormError] = useState(''), [notice, setNotice] = useState('');
  const [search, setSearch] = useState(''), [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null), [deleting, setDeleting] = useState<TeacherDirectoryEntry | null>(null);
  const [busy, setBusy] = useState(false), inFlight = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    request('GET', undefined, controller.signal).then(data => { setCatalog(data); saveTeacherCatalog(data); setError(''); }).catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [reload]);
  function open(entry?: TeacherDirectoryEntry, unresolved = '') {
    setFormError(''); setEditing({ entry, fullName: entry?.fullName ?? '', aliases: entry?.aliases.join('\n') ?? unresolved });
  }
  async function mutate(method: string, payload: unknown) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setFormError('');
    try {
      const data = await request(method, payload); setCatalog(data); saveTeacherCatalog(data);
      setEditing(null); setDeleting(null); setNotice(method === 'DELETE' ? 'Запись удалена. Сами пары и их история сохранены.' : 'Справочник сохранён. Полные имена применяются к расписанию и следующим загрузкам PDF.'); onSaved?.();
    } catch (reason) { setFormError(errorMessage(reason)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault(); if (!editing) return;
    void mutate(editing.entry ? 'PATCH' : 'POST', { ...(editing.entry ? { id: editing.entry.id, revision: editing.entry.revision } : {}), fullName: editing.fullName.trim(), aliases: editing.aliases.split(/\n/).map(value => value.trim()).filter(Boolean) });
  }
  const query = search.toLocaleLowerCase('ru');
  const teachers = catalog?.teachers.filter(entry => [entry.fullName, ...entry.aliases].some(value => value.toLocaleLowerCase('ru').includes(query))) ?? [];
  return <section className="teacher-directory" aria-labelledby="teacher-directory-heading">
    <header><div><span className="eyebrow">ИМЕНА В РАСПИСАНИИ</span><h2 id="teacher-directory-heading">Преподаватели</h2><p>Один раз укажи ФИО и сокращения из PDF — приложение будет подставлять полное имя.</p></div><span className="teacher-directory-icon"><BookUser size={24} /></span></header>
    <div className="teacher-directory-toolbar"><label><Search size={17} /><input aria-label="Найти преподавателя" placeholder="Фамилия или инициалы" value={search} onChange={event => setSearch(event.target.value)} /></label><button className="icon-button" aria-label="Обновить справочник" disabled={busy} onClick={() => setReload(value => value + 1)}><RefreshCw size={18} /></button><button className="primary" disabled={busy} onClick={() => open()}><Plus size={17} />Добавить</button></div>
    {notice && <p className="teacher-directory-notice" role="status">{notice}</p>}
    {error ? <ErrorState message={error} onRetry={() => setReload(value => value + 1)} /> : !catalog ? <Loading text="Загружаем справочник…" /> : <>
      {catalog.unresolved.length > 0 && <div className="teacher-directory-unresolved"><strong>Нужны полные имена</strong><p>Эти сокращения встречаются в расписании. Добавь только те ФИО, которые точно известны.</p><div>{catalog.unresolved.map(value => <button key={value} disabled={busy} onClick={() => open(undefined, value)}><Plus size={13} />{value}</button>)}</div></div>}
      <p className="teacher-directory-count">Преподавателей: {catalog.teachers.length}{search ? ` · Найдено: ${teachers.length}` : ''}</p>
      <div className="teacher-directory-list">{teachers.map(entry => <article key={entry.id}><div><strong>{entry.fullName}</strong><p>{entry.aliases.length ? entry.aliases.join(' · ') : 'Сокращения пока не добавлены'}</p></div><button className="icon-button" aria-label={`Изменить: ${entry.fullName}`} disabled={busy} onClick={() => open(entry)}><Pencil size={17} /></button><button className="icon-button" aria-label={`Удалить из справочника: ${entry.fullName}`} disabled={busy} onClick={() => { setFormError(''); setDeleting(entry); }}><Trash2 size={17} /></button></article>)}</div>
      {!teachers.length && <p className="teacher-directory-empty">{search ? 'Преподаватели не найдены.' : 'Добавь первого преподавателя.'}</p>}
    </>}
    {editing && <Dialog title={editing.entry ? 'Изменить преподавателя' : 'Добавить преподавателя'} closeDisabled={busy} onClose={() => setEditing(null)}><form className="teacher-directory-form" onSubmit={submit}>
      <label>Фамилия, имя, отчество<input autoComplete="off" required maxLength={160} disabled={busy} placeholder="Иванов Иван Иванович" value={editing.fullName} onChange={event => setEditing(value => value ? { ...value, fullName: event.target.value } : value)} /></label>
      <label>Сокращения из расписания<textarea rows={5} maxLength={4800} disabled={busy} placeholder={'Иванов И.И.\nИванов И.'} value={editing.aliases} onChange={event => setEditing(value => value ? { ...value, aliases: event.target.value } : value)} /></label>
      <p>Каждое сокращение — с новой строки. Одной фамилии недостаточно: преподаватели могут быть однофамильцами. Старое полное имя при исправлении сохранится как вариант написания.</p>
      {formError && <ErrorState message={formError} />}
      <footer><DialogCloseButton type="button" className="secondary" disabled={busy}>Отмена</DialogCloseButton><button className="primary" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить преподавателя'}</button></footer>
    </form></Dialog>}
    {deleting && <Dialog title="Удалить из справочника?" closeDisabled={busy} onClose={() => setDeleting(null)}><div className="teacher-directory-form"><strong>{deleting.fullName}</strong><p>Пары, заметки, отметки и история останутся. Сокращения этого преподавателя больше не будут автоматически заменяться полным именем.</p>{formError && <ErrorState message={formError} />}<footer><DialogCloseButton className="secondary" disabled={busy}>Оставить</DialogCloseButton><button className="secondary teacher-directory-delete" disabled={busy} onClick={() => void mutate('DELETE', { id: deleting.id, revision: deleting.revision })}>{busy ? 'Удаляем…' : 'Удалить запись'}</button></footer></div></Dialog>}
  </section>;
}
