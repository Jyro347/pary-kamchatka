'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Upload, FileText, Check, ChevronLeft, ChevronRight, Shield, ArrowRight, AlertTriangle, X, CircleHelp, Trash2 } from 'lucide-react';
import type { DraftItem, Group, ImportDraft, Lesson, ScheduleSource } from '@/domain/types';
import { collegeWeekType, MAX_PDF_BYTES, minuteClock, SPO_BELL_TIMES, type BellSchedule, type WeekType } from '@/domain/college-schedule';
import { api, ApiError, errorMessage } from '@/lib/api/client';
import { dateKey, addDays, formatDate, clock, dayIndex } from '@/domain/dates';
import { Dialog, DialogCloseButton } from '@/components/ui/dialog';
import { Loading, ErrorState } from '@/components/ui/states';
import { ManualScheduleEditor } from './manual-schedule-editor';
import { AdminUsersPanel } from './admin-users-panel';
import { TeacherDirectoryPanel } from './teacher-directory-panel';
import { BackupPanel } from './backup-panel';
import { PdfDraftReview } from './pdf-draft-review';

type WeekGroup = Group & { published: boolean; version: number; lessonCount: number; source?:ScheduleSource };

function lessonDescription(lesson: Lesson) {
  return `${lesson.teacher || 'Преподаватель не указан'} · ${lesson.deliveryMode === 'remote' ? 'Дистант' : lesson.room ? 'Ауд. ' + lesson.room : 'Аудитория не указана'}`;
}

function difference(item: DraftItem) {
  const before = item.before, after = item.after;
  if (item.kind === 'removed') return 'Пары нет в новом расписании. Она исчезнет из недели.';
  if (!before) return 'Новая пара';
  if (after.status === 'cancelled' && before.status !== 'cancelled') return 'Пара будет отмечена как отменённая';
  const changes: string[] = [];
  if (before.subject !== after.subject) changes.push(`Предмет: ${before.subject} → ${after.subject}`);
  if (before.startsAt !== after.startsAt || before.endsAt !== after.endsAt) changes.push(`Время: ${formatDate(dateKey(before.startsAt))}, ${clock(before.startsAt)}–${clock(before.endsAt)} → ${formatDate(dateKey(after.startsAt))}, ${clock(after.startsAt)}–${clock(after.endsAt)}`);
  if (before.teacher !== after.teacher) changes.push(`Преподаватель: ${before.teacher || '—'} → ${after.teacher || '—'}`);
  if (before.room !== after.room) changes.push(`Аудитория: ${before.room || '—'} → ${after.room || '—'}`);
  if (before.deliveryMode !== after.deliveryMode) changes.push(after.deliveryMode === 'remote' ? 'Переведено на дистант' : 'Очное занятие');
  if (before.status === 'cancelled' && after.status === 'scheduled') changes.push('Занятие восстановлено');
  return changes.join(' · ') || 'Без изменений';
}

export function AdminView({ groups, initialWeek }: { groups: Group[]; initialWeek: string }) {
  const [week, setWeek] = useState(initialWeek);
  const [weekType, setWeekType] = useState<WeekType | ''>(() => collegeWeekType(initialWeek) || '');
  const [bellTimes, setBellTimes] = useState<BellSchedule>(() => structuredClone(SPO_BELL_TIMES));
  const [weeks, setWeeks] = useState<WeekGroup[] | null>(null);
  const [error, setError] = useState('');
  const [upload, setUpload] = useState(false);
  const [help, setHelp] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');
  const [drag, setDrag] = useState(false);
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [conflict, setConflict] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState(groups[0]?.id ?? '');
  const [manualBusy, setManualBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const run = useRef(0), busyRef = useRef(false), draftRef = useRef<ImportDraft | null>(null);
  const abort = useRef<AbortController | null>(null);
  const blocked = busy || manualBusy;

  useEffect(() => { draftRef.current = draft; }, [draft]);
  useEffect(() => {
    let active = true;
    api.adminWeeks(week).then(data => { if (active) setWeeks(data.groups); }).catch(err => { if (active) setError(errorMessage(err)); });
    return () => { active = false; };
  }, [week, refresh]);
  useEffect(() => () => {
    run.current++;
    abort.current?.abort();
    const current = draftRef.current;
    if (current?.state === 'review') void api.cancelDraft(current.id).catch(() => {});
  }, []);

  function changeWeek(next: string) {
    if (busyRef.current || manualBusy) return;
    setWeek(next);
    setWeekType(collegeWeekType(next) || '');
    setWeeks(null);
    setError('');
    setNotice('');
  }

  async function removeSchedule() {
    if (busyRef.current || manualBusy || !weeks?.some(group => group.published)) return;
    const versions = Object.fromEntries(weeks.filter(group => group.published).map(group => [group.id, group.version]));
    busyRef.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.deleteWeek(week, versions);
      setDeleting(false);
      setWeeks(null);
      setRefresh(value => value + 1);
      setNotice(`Расписание недели с ${formatDate(week)} удалено. Связанные недели обновлены, заметки и отметки сохранены. Можно загрузить правильный PDF на эту же неделю.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setWeeks(null);
        setRefresh(value => value + 1);
        setError('Расписание уже изменилось. Обновляем данные — проверьте выбранную неделю и подтвердите удаление снова.');
      } else setError(errorMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function changeBell(day: keyof BellSchedule, slot: number, field: 'startMinute' | 'endMinute', value: string) {
    const [hour, minute] = value.split(':').map(Number);
    setBellTimes(current => ({ ...current, [day]: current[day].map(item => item.slot === slot ? { ...item, [field]: Number.isFinite(hour + minute) ? hour * 60 + minute : -1 } : item) }));
  }

  async function select(selected: File | undefined) {
    if (!selected || busyRef.current || manualBusy) return;
    setError('');
    if (!weekType) { setError('Выберите верхнюю или нижнюю неделю перед загрузкой PDF.'); return; }
    if (!selected.size || selected.size > MAX_PDF_BYTES) { setError('Выберите непустой PDF размером до 4 МБ.'); return; }
    if (!/\.pdf$/i.test(selected.name) || (selected.type && selected.type !== 'application/pdf')) { setError('Выберите файл в формате PDF.'); return; }
    const current = ++run.current;
    const controller = new AbortController();
    abort.current = controller;
    busyRef.current = true;
    setBusy(true);
    setSelectedFile(selected);
    setDraft(null);
    setConflict(false);
    try {
      const result = await api.createDraft(week, selected, { weekType, bellTimes }, controller.signal);
      if (current !== run.current) { void api.cancelDraft(result.id).catch(() => {}); return; }
      setDraft(result);
      setFilter(result.items[0]?.groupId || '');
    } catch (err) {
      if (current === run.current && !(err instanceof Error && err.name === 'AbortError')) setError(errorMessage(err));
    } finally {
      if (current === run.current) { busyRef.current = false; setBusy(false); abort.current = null; }
    }
  }

  async function cancel() {
    if (busyRef.current) return;
    if (draft?.state === 'review') {
      busyRef.current = true;
      setBusy(true);
      try { await api.cancelDraft(draft.id); } catch (err) { setError(errorMessage(err)); busyRef.current = false; setBusy(false); return; }
    }
    run.current++;
    setUpload(false);
    setDraft(null);
    setSelectedFile(null);
    setBusy(false);
    busyRef.current = false;
    setError('');
  }

  async function confirm(id: string, checked: boolean) {
    if (!draft || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    const ids = draft.items.filter(item => item.requiresReview && item.confirmed && item.id !== id).map(item => item.id);
    if (checked) ids.push(id);
    try { setDraft(await api.confirmDraft(draft.id, ids)); } catch (err) { setError(errorMessage(err)); } finally { busyRef.current = false; setBusy(false); }
  }

  async function publish() {
    if (!draft || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { setDraft(await api.publishDraft(draft.id)); setRefresh(value => value + 1); }
    catch (err) { setError(errorMessage(err)); setConflict(err instanceof ApiError && err.status === 409); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function confirmAll() {
    if (!draft || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { setDraft(await api.confirmDraft(draft.id, draft.items.filter(item => item.requiresReview).map(item => item.id))); }
    catch (err) { setError(errorMessage(err)); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function redo() {
    if (!draft || !selectedFile || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await api.cancelDraft(draft.id); }
    catch (err) { setError(errorMessage(err)); busyRef.current = false; setBusy(false); return; }
    busyRef.current = false;
    await select(selectedFile);
  }

  const reviews = draft?.items.filter(item => item.requiresReview) || [];
  const pending = reviews.filter(item => !item.confirmed).length;
  const draftGroups = groups.filter(group => draft?.items.some(item => item.groupId === group.id));
  const variant = weekType === 'upper' ? 'Верхняя неделя' : weekType === 'lower' ? 'Нижняя неделя' : 'Выберите тип недели';

  return <main className="admin-shell">
    <header className="admin-header"><Link className="back-button" href="/"><ArrowLeft size={18} /> К расписанию</Link><span className="admin-badge"><Shield size={15} /> Администратор</span></header>
    <div className="admin-title"><div><span className="eyebrow">ЦЕНТР УПРАВЛЕНИЯ</span><h1>Расписание колледжа</h1><p>Просмотр групп, ручные правки и публикация PDF. Время — UTC+12.</p></div><div className="admin-title-actions"><button className="secondary" disabled={blocked} onClick={() => setHelp(true)}><CircleHelp size={18} /> Как пользоваться</button><button className="primary" disabled={blocked} onClick={() => { setUpload(true); setError(''); setNotice(''); }}><Upload size={19} /> Загрузить новое расписание</button></div></div>
    <div className="admin-week-toolbar"><button className="icon-button" aria-label="Предыдущая неделя" disabled={blocked} onClick={() => changeWeek(addDays(week, -7))}><ChevronLeft size={20} /></button><h2>{formatDate(week)} — {formatDate(addDays(week, 5))}</h2><button className="icon-button" aria-label="Следующая неделя" disabled={blocked} onClick={() => changeWeek(addDays(week, 7))}><ChevronRight size={20} /></button><span>{variant}</span></div>
    <div className="admin-week-actions"><p>Удаление действует для всех групп выбранной недели.</p><button className="secondary admin-delete-button" disabled={blocked || !weeks?.some(group => group.published)} onClick={() => { setDeleting(true); setError(''); setNotice(''); }}><Trash2 size={17} /> Удалить расписание недели</button></div>
    {notice && <div className="admin-result" role="status"><Check size={20} /><p>{notice}</p></div>}
    {error && !upload && !deleting && <ErrorState message={error} onRetry={() => setRefresh(value => value + 1)} />}
    <div className="admin-notice"><FileText size={20} /><p><b>Импорт из PDF</b> Загружайте актуальное расписание каждую неделю. Если нового PDF нет, используется последний опубликованный файл с учётом верхней и нижней недели. Проверьте выбранную неделю и спорные пункты перед публикацией.</p></div>
    <ManualScheduleEditor groups={groups} groupId={selectedGroup} onGroupChange={setSelectedGroup} week={week} refreshKey={refresh} disabled={busy} onBusyChange={setManualBusy} onSaved={() => setRefresh(value => value + 1)} />
    <AdminUsersPanel groups={groups}/>
    <TeacherDirectoryPanel onSaved={() => setRefresh(value => value + 1)}/>
    <BackupPanel/>
    {!weeks ? <Loading /> : <div className="admin-groups">{weeks.map(group => <article key={group.id} className={group.id === selectedGroup ? 'admin-group-selected' : ''}><div><span className="group-monogram">{group.name.split(' ').at(-1)}</span><h3>{group.name}</h3><span className={`badge ${group.published ? 'badge-live' : ''}`}>{group.source?.mode==='carryover'?'ПЕРЕНЕСЕНО':group.published ? 'ОПУБЛИКОВАНО' : 'НЕТ ДАННЫХ'}</span></div><p>{group.lessonCount} занятий <span>Версия {group.version}</span></p>{group.source?.mode==='carryover'&&<p>По последнему расписанию · с {formatDate(group.source.sourceWeekStart)}</p>}<button type="button" className="admin-open-group" disabled={blocked} onClick={() => { setSelectedGroup(group.id); document.getElementById('manual-schedule-editor')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' }); }}>Открыть расписание <ArrowRight size={16} /></button></article>)}</div>}
    {help && <Dialog title="Как пользоваться админкой" onClose={() => setHelp(false)}>
      <p className="dialog-subtitle">PDF задаёт расписание всех групп. Отдельные изменения можно внести вручную.</p>
      <div className="info-box"><b>Если изменение прислали сообщением</b><p>Выберите неделю, затем группу в блоке «Посмотреть и изменить пары». Можно найти человека по логину — откроется выбранная им группа.</p><p>Нажмите на пару: измените день, время, предмет, преподавателя, аудиторию или формат. Для отмены есть отдельная кнопка. «Добавить пару» создаёт дополнительное занятие.</p><p>Для отсутствующего преподавателя выберите его в фильтре и проверьте все пары перед отменой. После предпросмотра нажмите «Сохранить для группы».</p><p>Изменения действуют для всей выбранной группы только на эту неделю. Новый PDF на ту же неделю может их заменить — проверьте предпросмотр импорта.</p></div>
      <ol className="admin-help-steps">
        <li><b>Выберите неделю.</b><p>Нажмите «Загрузить новое расписание» и укажите понедельник той недели, с которой действует файл.</p></li>
        <li><b>Проверьте вариант и время.</b><p>Верхняя или нижняя неделя выбирается автоматически по календарю. Звонки уже настроены для СПО; время везде UTC+12. Меняйте их только при новом расписании звонков.</p></li>
        <li><b>Выберите PDF.</b><p>Подойдёт текстовая таблица колледжа размером до 4 МБ. После чтения файла появится предпросмотр.</p></li>
        <li><b>Сверьте занятия.</b><p>Переключайте группы в предпросмотре, проверяйте предметы, преподавателей и аудитории. Подтвердите спорные пункты после сверки с PDF.</p></li>
        <li><b>Нажмите «Опубликовать».</b><p>После публикации студенты увидят новое расписание при обновлении приложения. До этого загрузка остаётся черновиком.</p></li>
      </ol>
      <div className="info-box"><b>Если расписание изменилось</b><p>Загрузите правильный PDF на ту же неделю и опубликуйте его — предварительно удалять расписание не нужно.</p><p>Если нового файла нет, приложение использует последнее опубликованное расписание с учётом верхней или нижней недели.</p></div>
      <div className="admin-help-close"><DialogCloseButton className="primary">Понятно <Check size={18} /></DialogCloseButton></div>
    </Dialog>}
    {deleting && <Dialog title="Удалить расписание недели?" onClose={() => { if (!busyRef.current) { setDeleting(false); setError(''); } }} closeDisabled={busy}>
      <p className="dialog-subtitle">{formatDate(week)} — {formatDate(addDays(week, 5))} · все группы</p>
      <div className="admin-delete-warning"><AlertTriangle size={22} /><div><b>Расписание выбранной недели исчезнет у студентов до загрузки нового PDF.</b><p>Недели, перенесённые из этого файла, будут пересчитаны по последнему оставшемуся расписанию. Заметки и отметки сохранятся.</p></div></div>
      <p className="admin-delete-hint">Если расписание изменилось, проще загрузить новый PDF на эту же неделю. Приложение покажет изменения перед публикацией.</p>
      {error && <ErrorState message={error} onRetry={() => setRefresh(value => value + 1)} />}
      <div className="import-actions"><DialogCloseButton className="secondary" disabled={busy}>Оставить расписание</DialogCloseButton><button className="secondary admin-delete-button" disabled={busy || !weeks?.some(group => group.published)} onClick={() => void removeSchedule()}><Trash2 size={17} /> {busy ? 'Удаляем…' : 'Удалить для всех групп'}</button></div>
    </Dialog>}
    {upload && <Dialog title={draft?.state === 'published' ? 'Расписание опубликовано' : 'Новое расписание'} onClose={() => void cancel()} closeDisabled={busy} wide>
      {draft?.state === 'published' ? <div className="publish-success"><span className="success-orb"><Check size={36} /></span><h2>Новая неделя готова</h2><p>Изменения записаны в базу и историю. Студенты увидят их при обновлении расписания.</p><DialogCloseButton className="primary">Готово <Check size={18} /></DialogCloseButton></div> : <>
        <p className="dialog-subtitle">{formatDate(week)} — {formatDate(addDays(week, 5))} · {variant}</p>
        {!draft ? <>
          <div className="import-settings"><label>Начало учебной недели<input type="date" value={week} disabled={busy} onChange={event => { const next = event.target.value; if (!next || dayIndex(next) !== 0) { setError('Выберите понедельник — начало учебной недели.'); return; } changeWeek(next); }} /></label><label>Вариант расписания<select aria-label="Тип недели" value={weekType} disabled={busy} onChange={event => setWeekType(event.target.value as WeekType | '')}><option value="">Выберите тип</option><option value="upper">Верхняя неделя</option><option value="lower">Нижняя неделя</option></select></label></div>
          <p className="helper">Календарь 2026–2027: тип недели определяется автоматически. В двойных клетках выбирается соответствующая половина.</p>
          <details className="bell-settings"><summary>Время пар · СПО</summary><p className="helper">Звонки по приказу от 11.03.2026. В субботу четвёртая и следующие пары проходят раньше.</p>{(['weekdays', 'saturday'] as const).map(day => <div key={day}><h3>{day === 'weekdays' ? 'Понедельник — пятница' : 'Суббота'}</h3>{bellTimes[day].map(item => <div className="bell-row" key={item.slot}><span>{item.slot} пара</span><input type="time" aria-label={`${day === 'weekdays' ? 'Будни' : 'Суббота'}, ${item.slot} пара, начало`} value={item.startMinute < 0 ? '' : minuteClock(item.startMinute)} disabled={busy} onChange={event => changeBell(day, item.slot, 'startMinute', event.target.value)} /><span>—</span><input type="time" aria-label={`${day === 'weekdays' ? 'Будни' : 'Суббота'}, ${item.slot} пара, конец`} value={item.endMinute < 0 ? '' : minuteClock(item.endMinute)} disabled={busy} onChange={event => changeBell(day, item.slot, 'endMinute', event.target.value)} /></div>)}</div>)}</details>
          <div className={`upload-zone ${drag ? 'upload-drag' : ''}`} onDragOver={event => { event.preventDefault(); if (!busy) setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={event => { event.preventDefault(); setDrag(false); void select(event.dataTransfer.files[0]); }}><span className="upload-icon"><Upload size={28} /></span><h3>{busy ? 'Читаем таблицу расписания…' : 'Добавьте PDF с расписанием'}</h3><p>{busy ? selectedFile?.name : 'Перетащите файл сюда или выберите на устройстве'}</p><button className="secondary" disabled={busy || !weekType} onClick={() => fileInput.current?.click()}>{busy ? 'Готовим предпросмотр…' : 'Выбрать PDF'}</button><small>PDF с текстовой таблицей колледжа · до 4 МБ</small><input ref={fileInput} type="file" accept="application/pdf,.pdf" className="sr-only" aria-label="PDF с расписанием" disabled={busy} onChange={event => { void select(event.target.files?.[0]); event.target.value = ''; }} /></div>
        </> : <>
          <div className="info-box"><b>{draft.source?.fileName||selectedFile?.name}</b><p>{variant} · время пар СПО. {draft.source?.effectiveFrom&&`Файл действует с ${formatDate(draft.source.effectiveFrom)}. `}Изменения появятся у студентов после публикации.</p>{draft.source?.warnings.map(warning=><p key={warning}>{warning}</p>)}</div>
          <div className="draft-summary">{[{ title: 'Групп', value: draft.summary.groups }, { title: 'Занятий', value: draft.summary.lessons }, { title: 'Изменений', value: draft.summary.changes }, { title: 'На проверку', value: draft.summary.review }].map(stat => <div key={stat.title}><strong>{stat.value}</strong><span>{stat.title}</span></div>)}</div>
          {reviews.length > 0 && <>
            <h3 className="review-heading"><AlertTriangle size={18} /> Требуют подтверждения</h3>
            <PdfDraftReview key={draft.id} items={draft.items} groups={groups} file={selectedFile} disabled={busy || conflict}
              describeChange={difference} onConfirm={(id, checked) => void confirm(id, checked)} />
            {pending > 0 && <button className="secondary review-confirm-all" disabled={busy || conflict} onClick={() => void confirmAll()}><Check size={16} /> Я проверил все {reviews.length} пунктов</button>}
          </>}
          <div className="preview-header"><h3>Предпросмотр</h3><label className="sr-only" htmlFor="draft-group">Группа предпросмотра</label><select id="draft-group" value={filter} onChange={event => setFilter(event.target.value)}>{draftGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></div>
          <div className="draft-lessons">{draft.items.filter(item => item.groupId === filter).map(item => <article key={item.id} className={item.kind !== 'unchanged' ? 'diff-row' : ''}><span>{formatDate(dateKey(item.after.startsAt), { weekday: 'short', day: 'numeric' })}<small>{clock(item.after.startsAt)} — {clock(item.after.endsAt)}</small></span><div><h4>{item.after.subject}</h4><p>{lessonDescription(item.after)}</p>{item.kind !== 'unchanged' && <p>{difference(item)}</p>}</div>{item.kind !== 'unchanged' && <span className={`badge ${item.after.status === 'cancelled' ? 'badge-cancelled' : 'badge-changed'}`}>{item.kind === 'removed' ? 'УБРАНО ИЗ НЕДЕЛИ' : item.after.status === 'cancelled' ? 'ОТМЕНЕНО' : item.before ? 'ИЗМЕНЕНО' : 'ДОБАВЛЕНО'}</span>}</article>)}</div>
        </>}
        {error && <ErrorState message={error} />}
        <div className="import-actions"><DialogCloseButton className="secondary" disabled={busy}><X size={17} /> Отменить импорт</DialogCloseButton>{draft && (conflict ? <button className="primary" disabled={busy} onClick={() => void redo()}>Обновить предпросмотр</button> : <button className="primary" disabled={busy || pending > 0} onClick={() => void publish()}>{busy ? 'Подождите…' : pending ? `Осталось подтвердить: ${pending}` : 'Опубликовать'} {!pending && <ArrowRight size={17} />}</button>)}</div>
      </>}
    </Dialog>}
  </main>;
}
