'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, CalendarDays, Check, Clock3, GraduationCap, ListFilter, Pencil, Plus, RefreshCw, Search, ShieldCheck, Undo2, Users, Video, X, Ban } from 'lucide-react';
import type { AdminLessonInput, AdminSchedule, AdminUser, Group, Lesson } from '@/domain/types';
import { addDays, clock, dateKey, dayIndex, formatDate } from '@/domain/dates';
import { minuteClock, SPO_BELL_TIMES, type BellSchedule } from '@/domain/college-schedule';
import { TEACHER_NAMES, teacherIdentity } from '@/domain/teachers';
import { cachedTeacherCatalog, cachedTeacherResolver, refreshTeacherDirectory } from '@/lib/teacher-directory';
import { api, ApiError, errorMessage } from '@/lib/api/client';
import { Dialog, DialogCloseButton } from '@/components/ui/dialog';
import { GroupPicker } from '@/components/ui/group-picker';
import { ErrorState, Loading } from '@/components/ui/states';
import './manual-schedule-editor.css';

type EditorProps = {
  groups: Group[];
  groupId: string;
  onGroupChange: (groupId: string) => void;
  week: string;
  refreshKey: number;
  disabled?: boolean;
  onBusyChange: (busy: boolean) => void;
  onSaved: () => void;
};
type LessonForm = {
  date: string; slot: string; start: string; end: string; subject: string; teacher: string;
  room: string; lessonType: string; status: Lesson['status']; deliveryMode: Lesson['deliveryMode'];
};
type EditState = { key: string; before?: Lesson; form: LessonForm; error: string };
type Proposal = { key: string; version: number; changes: AdminLessonInput[]; conflict: boolean; title: string };
type LoadedSchedule = { token: string; data?: AdminSchedule; error?: string };
const DAYS = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];

function pairCount(count: number) {
  const last = count % 10, tens = count % 100;
  return `${count} ${tens >= 11 && tens <= 14 ? 'пар' : last === 1 ? 'пара' : last >= 2 && last <= 4 ? 'пары' : 'пар'}`;
}

function lessonInput(lesson: Lesson): AdminLessonInput {
  return { id: lesson.id, startsAt: lesson.startsAt, endsAt: lesson.endsAt, subject: lesson.subject, teacher: lesson.teacher,
    room: lesson.room, lessonType: lesson.lessonType, status: lesson.status, deliveryMode: lesson.deliveryMode };
}

function lessonDifferences(before: Lesson | undefined, after: AdminLessonInput) {
  if (!before) return ['Добавлена новая пара'];
  const changes: string[] = [];
  const resolveTeacher = cachedTeacherResolver();
  if (before.subject !== after.subject) changes.push('Предмет');
  if (before.startsAt !== after.startsAt || before.endsAt !== after.endsAt) changes.push('День и время');
  if (teacherIdentity(before.teacher, resolveTeacher) !== teacherIdentity(after.teacher, resolveTeacher)) changes.push('Преподаватель');
  if (before.room !== after.room) changes.push('Аудитория');
  if (before.lessonType !== after.lessonType) changes.push('Вид занятия');
  if (before.status !== after.status) changes.push(after.status === 'cancelled' ? 'Пара отменяется' : 'Пара восстанавливается');
  if (before.deliveryMode !== after.deliveryMode) changes.push(after.deliveryMode === 'remote' ? 'Переход на дистант' : 'Очное занятие');
  return changes;
}

function bellsFor(date: string, bells: BellSchedule) { return dayIndex(date) === 5 ? bells.saturday : bells.weekdays; }
function slotFor(lesson: Lesson, bells: BellSchedule) {
  const start = clock(lesson.startsAt), end = clock(lesson.endsAt);
  return bellsFor(dateKey(lesson.startsAt), bells).find(item => minuteClock(item.startMinute) === start && minuteClock(item.endMinute) === end)?.slot?.toString() ?? '';
}
function formFor(lesson: Lesson, bells: BellSchedule): LessonForm {
  return { date: dateKey(lesson.startsAt), slot: slotFor(lesson, bells), start: clock(lesson.startsAt), end: clock(lesson.endsAt),
    subject: lesson.subject, teacher: lesson.teacher, room: lesson.room ?? '', lessonType: lesson.lessonType ?? '', status: lesson.status, deliveryMode: lesson.deliveryMode };
}
function toInput(form: LessonForm, id?: string): AdminLessonInput {
  return { ...(id ? { id } : {}), startsAt: Date.parse(`${form.date}T${form.start}:00+12:00`), endsAt: Date.parse(`${form.date}T${form.end}:00+12:00`),
    subject: form.subject.trim(), teacher: form.teacher.trim(), room: form.room.trim() || null,
    lessonType: form.lessonType.trim() || null, status: form.status, deliveryMode: form.deliveryMode };
}
function LessonSummary({ lesson, empty = 'Такой пары пока нет' }: { lesson?: Lesson | AdminLessonInput; empty?: string }) {
  if (!lesson) return <p className="amse-summary-empty">{empty}</p>;
  return <div className="amse-summary">
    <span>{formatDate(dateKey(lesson.startsAt), { weekday: 'short', day: 'numeric', month: 'short' })} · {clock(lesson.startsAt)}–{clock(lesson.endsAt)}</span>
    <strong>{lesson.subject}</strong><p>{lesson.teacher || 'Преподаватель не указан'}</p>
    <p>{lesson.deliveryMode === 'remote' ? 'Дистант' : lesson.room ? `Ауд. ${lesson.room}` : 'Аудитория не указана'}{lesson.lessonType ? ` · ${lesson.lessonType}` : ''}</p>
    {lesson.status === 'cancelled' && <small className="amse-cancelled-label">Отменена</small>}
  </div>;
}

export function ManualScheduleEditor({ groups, groupId, onGroupChange, week, refreshKey, disabled = false, onBusyChange, onSaved }: EditorProps) {
  const [loaded, setLoaded] = useState<LoadedSchedule | null>(null);
  const [reload, setReload] = useState(0);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [usersError, setUsersError] = useState('');
  const [usersReload, setUsersReload] = useState(0);
  const [userPicker, setUserPicker] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [view, setView] = useState<'week' | 'day'>('week');
  const [day, setDay] = useState(0);
  const [search, setSearch] = useState('');
  const [directoryNames, setDirectoryNames] = useState<readonly string[]>(TEACHER_NAMES);
  const [teacher, setTeacher] = useState('');
  const [editing, setEditing] = useState<EditState | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const requestSequence = useRef(0);
  const scope = `${groupId}:${week}`;
  const token = `${scope}:${refreshKey}:${reload}`;
  const schedule = loaded?.token === token ? loaded.data : undefined;
  const fetchError = loaded?.token === token ? loaded.error : '';
  const group = groups.find(item => item.id === groupId);
  const bells = schedule?.bellTimes ?? SPO_BELL_TIMES;
  const activeEdit = editing?.key === scope ? editing : null;
  const activeProposal = proposal?.key === scope ? proposal : null;
  const operationOpen = !!activeEdit || !!activeProposal;
  const selectedUser = users?.find(item => item.id === selectedUserId && item.groupId === groupId);
  const locked = disabled || busy;

  useEffect(() => {
    if (!groupId) return;
    const sequence = ++requestSequence.current;
    let active = true;
    api.adminSchedule(groupId, week).then(data => {
      if (active && sequence === requestSequence.current) setLoaded({ token, data });
    }).catch(error => {
      if (active && sequence === requestSequence.current) setLoaded({ token, error: errorMessage(error) });
    });
    return () => { active = false; };
  }, [groupId, week, token]);

  useEffect(() => {
    let active = true;
    api.adminUsers().then(result => { if (active) { setUsers(result.users); setUsersError(''); } })
      .catch(error => { if (active) setUsersError(errorMessage(error)); });
    return () => { active = false; };
  }, [usersReload]);

  useEffect(() => {
    let active = true;
    void refreshTeacherDirectory().then(() => { if (active) setDirectoryNames(cachedTeacherCatalog()?.teachers.map(entry => entry.fullName) ?? TEACHER_NAMES); });
    return () => { active = false; };
  }, [refreshKey]);

  useEffect(() => { onBusyChange(busy || operationOpen); }, [busy, operationOpen, onBusyChange]);
  useEffect(() => () => { requestSequence.current++; }, []);

  const lessons = schedule?.lessons ?? [];
  const teachers = [...new Set(lessons.map(item => item.teacher).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
  const teacherSuggestions = [...new Set([...directoryNames, ...teachers])].sort((a, b) => a.localeCompare(b, 'ru'));
  const effectiveTeacher = teachers.includes(teacher) ? teacher : '';
  const query = search.trim().toLocaleLowerCase('ru');
  const filtered = lessons.filter(item => (!effectiveTeacher || item.teacher === effectiveTeacher)
    && (!query || `${item.subject} ${item.teacher} ${item.room ?? ''}`.toLocaleLowerCase('ru').includes(query)));
  const cancellable = filtered.filter(item => item.status === 'scheduled');
  const groupUsers = users?.filter(item => item.groupId === groupId).length;
  const pickedUsers = users?.filter(item => {
    const groupName = groups.find(candidate => candidate.id === item.groupId)?.name ?? '';
    return `${item.login} ${groupName}`.toLocaleLowerCase('ru').includes(userSearch.trim().toLocaleLowerCase('ru'));
  }) ?? [];
  const preview = activeProposal?.changes.map(change => ({ change, before: lessons.find(item => item.id === change.id) })) ?? [];
  const missingChangedLesson = preview.some(item => item.change.id && !item.before);
  const hasPreviewChanges = preview.some(item => lessonDifferences(item.before, item.change).length > 0);

  function chooseGroup(next: string, userId = '') {
    if (busyRef.current || disabled) return;
    setSelectedUserId(userId); setSearch(''); setTeacher(''); setNotice(null); setSaveError('');
    setEditing(null); setProposal(null); onGroupChange(next);
  }
  function openEdit(lesson?: Lesson, selectedDay = day) {
    if (locked || !schedule) return;
    const date = addDays(week, selectedDay), first = bellsFor(date, bells)[0];
    const form: LessonForm = lesson ? formFor(lesson, bells) : { date, slot: first.slot.toString(), start: minuteClock(first.startMinute), end: minuteClock(first.endMinute),
      subject: '', teacher: effectiveTeacher, room: '', lessonType: '', status: 'scheduled', deliveryMode: 'onsite' };
    setEditing({ key: scope, before: lesson, form, error: '' }); setNotice(null);
  }
  function changeForm(field: keyof LessonForm, value: string) {
    setEditing(current => current ? { ...current, error: '', form: { ...current.form, [field]: value } } : current);
  }
  function changeDate(date: string) {
    setEditing(current => {
      if (!current || current.key !== scope) return current;
      const slot = bellsFor(date, bells).find(item => item.slot.toString() === current.form.slot);
      return { ...current, error: '', form: { ...current.form, date,
        ...(slot ? { start: minuteClock(slot.startMinute), end: minuteClock(slot.endMinute) } : {}) } };
    });
  }
  function changeSlot(value: string) {
    setEditing(current => {
      if (!current || current.key !== scope) return current;
      const slot = bellsFor(current.form.date, bells).find(item => item.slot.toString() === value);
      return { ...current, error: '', form: { ...current.form, slot: value,
        ...(slot ? { start: minuteClock(slot.startMinute), end: minuteClock(slot.endMinute) } : {}) } };
    });
  }
  function reviewForm(event: FormEvent) {
    event.preventDefault();
    if (!activeEdit || !schedule || locked) return;
    const after = toInput(activeEdit.form, activeEdit.before?.id);
    let message = '';
    if (activeEdit.form.date < week || activeEdit.form.date > addDays(week, 5)) message = 'Выберите день с понедельника по субботу выбранной недели.';
    else if (!after.subject) message = 'Напишите название предмета.';
    else if (!Number.isFinite(after.startsAt + after.endsAt) || after.endsAt <= after.startsAt) message = 'Время окончания должно быть позже начала.';
    else if (!lessonDifferences(activeEdit.before, after).length) message = 'Пока ничего не изменилось. Измените пару или закройте окно.';
    if (message) { setEditing({ ...activeEdit, error: message }); return; }
    setProposal({ key: scope, version: schedule.version, changes: [after], conflict: false, title: activeEdit.before ? 'Проверить изменение пары' : 'Проверить новую пару' });
    setEditing(null); setSaveError('');
  }
  function reviewCancellation(lesson: Lesson) {
    if (locked || !schedule) return;
    setProposal({ key: scope, version: schedule.version, changes: [{ ...lessonInput(lesson), status: lesson.status === 'cancelled' ? 'scheduled' : 'cancelled' }], conflict: false,
      title: lesson.status === 'cancelled' ? 'Восстановить пару?' : 'Отменить пару?' }); setSaveError(''); setNotice(null);
  }
  function reviewTeacherCancellation() {
    if (!effectiveTeacher || !schedule || !cancellable.length || locked) return;
    setProposal({ key: scope, version: schedule.version, changes: cancellable.map(lesson => ({ ...lessonInput(lesson), status: 'cancelled' })), conflict: false,
      title: 'Отменить выбранные пары преподавателя?' }); setSaveError(''); setNotice(null);
  }
  async function save() {
    if (!activeProposal || !schedule || locked || busyRef.current || activeProposal.conflict || missingChangedLesson || !hasPreviewChanges) return;
    if (schedule.version !== activeProposal.version) {
      setProposal({ ...activeProposal, conflict: true }); setSaveError('Версия расписания изменилась. Проверьте обновлённые данные перед сохранением.'); return;
    }
    busyRef.current = true; setBusy(true); setSaveError('');
    const sequence = ++requestSequence.current;
    try {
      const result = await api.saveAdminSchedule(groupId, week, { version: activeProposal.version, changes: activeProposal.changes });
      if (sequence !== requestSequence.current) return;
      setLoaded({ token, data: result }); setProposal(null);
      setNotice({ key: scope, text: `Сохранено. Группа ${group?.name ?? ''} увидит изменения на неделе с ${formatDate(week)}. Другие недели не менялись.` });
      onSaved();
    } catch (error) {
      if (sequence !== requestSequence.current) return;
      if (error instanceof ApiError && error.status === 409 && (error.code === 'SCHEDULE_CONFLICT' || error.code === 'LESSON_SCOPE')) {
        setProposal({ ...activeProposal, conflict: true });
        setSaveError(`${error.message} Загружаем свежие данные: сравните их с вашей правкой и подтвердите ещё раз.`);
        setReload(value => value + 1);
      } else setSaveError(errorMessage(error));
    } finally { busyRef.current = false; setBusy(false); }
  }

  function reviseProposal() {
    if (!activeProposal || activeProposal.changes.length !== 1 || locked) return;
    const after = activeProposal.changes[0], before = lessons.find(lesson => lesson.id === after.id);
    const form = formFor({ ...after, id: after.id ?? '', groupId, updatedAt: 0 }, bells);
    setEditing({ key: scope, before, form, error: saveError }); setProposal(null); setSaveError('');
  }

  function lessonCard(lesson: Lesson) {
    const slot = lesson.slot?.toString() ?? slotFor(lesson, bells);
    return <article className={`amse-lesson ${lesson.status === 'cancelled' ? 'amse-lesson-cancelled' : ''}`} key={lesson.id}>
      <button type="button" className="amse-lesson-open" aria-label={`Изменить: ${lesson.subject}, ${clock(lesson.startsAt)}`} disabled={locked} onClick={() => openEdit(lesson)}>
        <span className="amse-lesson-time"><small>{slot ? `Пара ${slot}` : 'Занятие'}</small><strong>{clock(lesson.startsAt)}</strong><small>{clock(lesson.endsAt)}</small></span>
        <span className="amse-lesson-body"><strong>{lesson.subject}</strong><span>{lesson.teacher || 'Преподаватель не указан'}</span><small>{lesson.deliveryMode === 'remote' ? <><Video size={12} /> Дистант</> : lesson.room ? `Ауд. ${lesson.room}` : 'Без аудитории'}{lesson.lessonType ? ` · ${lesson.lessonType}` : ''}</small>{lesson.status === 'cancelled' && <em>Отменена</em>}</span>
        <Pencil size={15} className="amse-lesson-pencil" aria-hidden="true" />
      </button>
      <div className="amse-lesson-actions"><button type="button" disabled={locked} onClick={() => openEdit(lesson)}><Pencil size={13} /> Изменить</button><button type="button" disabled={locked} onClick={() => reviewCancellation(lesson)}>{lesson.status === 'cancelled' ? <Undo2 size={13} /> : <Ban size={13} />}{lesson.status === 'cancelled' ? 'Восстановить' : 'Отменить'}</button></div>
    </article>;
  }

  return <section className="amse" id="manual-schedule-editor" aria-labelledby="amse-title">
    <header className="amse-header"><div><span className="eyebrow">РУЧНЫЕ ИЗМЕНЕНИЯ</span><h2 id="amse-title">Посмотреть и изменить пары</h2><p>Выберите группу или найдите человека по логину.</p></div><span className="amse-header-icon"><CalendarDays size={23} /></span></header>
    <div className="amse-selectors"><div><label className="amse-field-caption">Учебная группа</label><GroupPicker groups={groups} value={groupId} disabled={locked} onChange={chooseGroup} label="Группа для редактирования" /></div><div><span className="amse-field-caption">Зарегистрированные пользователи</span><button className="secondary amse-users-button" type="button" disabled={locked} onClick={() => { setUserSearch(''); setUserPicker(true); }}><Users size={19} /><span><strong>{selectedUser?.login ?? 'Найти пользователя'}</strong><small>{selectedUser ? `Открыта его группа: ${group?.name}` : users ? `${users.length} аккаунтов · перейти к их группе` : 'Просмотр по логину'}</small></span><Search size={17} /></button></div></div>
    {group && <div className="amse-scope"><ShieldCheck size={20} /><p><strong>{group.name} · {formatDate(week)} — {formatDate(addDays(week, 5))}</strong><span>Изменения видны всей группе{groupUsers !== undefined ? ` · пользователей: ${groupUsers}` : ''}. Только на этой неделе; следующие недели остаются по PDF.</span></p><span className="amse-zone">UTC+12</span></div>}
    {notice?.key === scope && <div className="amse-notice" role="status"><Check size={18} /><p>{notice.text}</p></div>}
    {!groupId ? <p className="amse-empty">Выберите группу, чтобы открыть её расписание.</p> : fetchError ? <ErrorState message={fetchError} onRetry={() => setReload(value => value + 1)} /> : !schedule ? <Loading text="Открываем расписание группы…" /> : <>
      <div className="amse-toolbar"><div className="amse-view-toggle" aria-label="Режим просмотра"><button type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>Неделя</button><button type="button" aria-pressed={view === 'day'} onClick={() => setView('day')}>День</button></div><span className="amse-version">Версия {schedule.version}{schedule.manual ? ' · есть ручные правки' : schedule.source?.mode === 'carryover' ? ' · из последнего PDF' : ''}</span><button type="button" className="icon-button" aria-label="Обновить расписание группы" disabled={locked} onClick={() => { setReload(value => value + 1); setUsersReload(value => value + 1); }}><RefreshCw size={17} /></button><button className="primary" type="button" disabled={locked} onClick={() => openEdit()}><Plus size={17} /> Добавить пару</button></div>
      {!schedule.published && <p className="amse-unpublished"><GraduationCap size={18} /> Расписания этой недели ещё нет. Можно добавить пары вручную и опубликовать их для группы.</p>}
      {schedule.manual && <p className="amse-pdf-hint">Новый PDF на эту же неделю может заменить ручные правки. После импорта проверьте предпросмотр.</p>}
      <div className="amse-filters"><label className="amse-search"><Search size={17} /><input type="search" aria-label="Поиск предмета, преподавателя или аудитории" value={search} placeholder="Предмет, преподаватель, кабинет" onChange={event => setSearch(event.target.value)} /></label><label className="amse-teacher"><ListFilter size={17} /><span className="sr-only">Преподаватель</span><select aria-label="Фильтр по преподавателю" value={effectiveTeacher} onChange={event => setTeacher(event.target.value)}><option value="">Все преподаватели</option>{teachers.map(name => <option key={name}>{name}</option>)}</select></label>{(search || effectiveTeacher) && <button type="button" className="icon-button" aria-label="Сбросить фильтры" onClick={() => { setSearch(''); setTeacher(''); }}><X size={17} /></button>}</div>
      {effectiveTeacher && <div className="amse-bulk"><p><strong>{effectiveTeacher}</strong><span>{pairCount(filtered.length)} по текущему фильтру · только группа {group?.name}</span></p><button type="button" className="secondary" disabled={locked || !cancellable.length} onClick={reviewTeacherCancellation}><Ban size={16} /> Отменить пары ({cancellable.length})</button></div>}
      {view === 'day' && <div className="amse-day-picker" aria-label="День недели">{DAYS.map((name, index) => <button type="button" key={name} aria-pressed={day === index} onClick={() => setDay(index)}><span>{name.slice(0, 2)}</span><strong>{addDays(week, index).slice(-2)}</strong></button>)}</div>}
      <div className={`amse-week-grid ${view === 'day' ? 'amse-single-day' : ''}`}>{DAYS.map((name, index) => {
        if (view === 'day' && index !== day) return null;
        const date = addDays(week, index), dayLessons = filtered.filter(item => dateKey(item.startsAt) === date).sort((a, b) => a.startsAt - b.startsAt);
        return <section className="amse-day" key={date}><header><h3>{name}</h3><span>{formatDate(date, { day: 'numeric', month: 'short' })}</span></header><div className="amse-day-lessons">{dayLessons.length ? dayLessons.map(lessonCard) : <p className="amse-day-empty">{search || effectiveTeacher ? 'Нет пар по фильтру' : 'Пар нет — свободный день'}</p>}</div><button type="button" className="amse-day-add" disabled={locked} onClick={() => openEdit(undefined, index)}><Plus size={14} /> Добавить в этот день</button></section>;
      })}</div><p className="amse-footer"><Clock3 size={14} /> Все дни и время — по Камчатке, UTC+12. Студенты увидят правки после сохранения и обновления расписания.</p>
    </>}

    {userPicker && <Dialog title="Открыть расписание пользователя" onClose={() => setUserPicker(false)}><div className="amse-user-picker"><p>Нажмите на логин, чтобы посмотреть расписание выбранной им группы. Правки действуют для всей группы.</p><label className="amse-search"><Search size={18} /><input type="search" aria-label="Найти пользователя по логину или группе" autoComplete="off" value={userSearch} onChange={event => setUserSearch(event.target.value)} placeholder="Логин или группа" /></label>{usersError ? <ErrorState message={usersError} onRetry={() => setUsersReload(value => value + 1)} /> : !users ? <Loading text="Загружаем пользователей…" /> : <><div className="amse-user-count">Найдено: {pickedUsers.length}</div><div className="amse-users-list">{pickedUsers.map(user => <DialogCloseButton type="button" key={user.id} disabled={locked || !groups.some(item => item.id === user.groupId)} className="amse-user-option" onClickCapture={() => chooseGroup(user.groupId, user.id)}><span><strong>{user.login}</strong><small>{groups.find(item => item.id === user.groupId)?.name ?? 'Группа недоступна'}</small></span><ArrowRight size={17} /></DialogCloseButton>)}</div>{pickedUsers.length === 0 && <p className="amse-empty">Такого пользователя нет. Попробуйте другой логин или название группы.</p>}</>}</div></Dialog>}

    {activeEdit && <Dialog key={`edit:${activeEdit.before?.id ?? 'new'}`} title={activeEdit.before ? 'Изменить пару' : 'Добавить пару'} onClose={() => { if (!busyRef.current) setEditing(null); }} closeDisabled={locked} wide><form className="amse-edit-form" onSubmit={reviewForm}><p className="amse-dialog-scope">Группа {group?.name} · неделя с {formatDate(week)} · время UTC+12</p><div className="amse-edit-fields"><label>День<select value={activeEdit.form.date} required onChange={event => changeDate(event.target.value)}>{DAYS.map((name, index) => <option key={name} value={addDays(week, index)}>{name} · {formatDate(addDays(week, index))}</option>)}</select></label><label>Номер пары<select value={activeEdit.form.slot} onChange={event => changeSlot(event.target.value)}><option value="">Другое время</option>{bellsFor(activeEdit.form.date, bells).map(item => <option key={item.slot} value={item.slot}>{item.slot} пара · {minuteClock(item.startMinute)}–{minuteClock(item.endMinute)}</option>)}</select></label><label>Начало · UTC+12<input type="time" value={activeEdit.form.start} required onChange={event => { changeForm('start', event.target.value); changeForm('slot', ''); }} /></label><label>Окончание · UTC+12<input type="time" value={activeEdit.form.end} required onChange={event => { changeForm('end', event.target.value); changeForm('slot', ''); }} /></label><label className="amse-field-wide">Предмет<input value={activeEdit.form.subject} required maxLength={300} onChange={event => changeForm('subject', event.target.value)} placeholder="Название предмета" /></label><label className="amse-field-wide">Преподаватель<input value={activeEdit.form.teacher} maxLength={200} list="amse-teacher-suggestions" onChange={event => changeForm('teacher', event.target.value)} placeholder="Фамилия, имя и отчество" /><datalist id="amse-teacher-suggestions">{teacherSuggestions.map(name => <option value={name} key={name} />)}</datalist></label><label>Аудитория<input value={activeEdit.form.room} maxLength={100} onChange={event => changeForm('room', event.target.value)} placeholder="Например, 504" /></label><label>Вид занятия<input value={activeEdit.form.lessonType} maxLength={100} onChange={event => changeForm('lessonType', event.target.value)} placeholder="Например, практика" /></label><label>Формат<select value={activeEdit.form.deliveryMode} onChange={event => changeForm('deliveryMode', event.target.value)}><option value="onsite">Очная пара</option><option value="remote">Дистант</option></select></label><label>Статус<select value={activeEdit.form.status} onChange={event => changeForm('status', event.target.value)}><option value="scheduled">Проводится</option><option value="cancelled">Отменена</option></select></label></div><p className="amse-edit-hint">Выбор номера пары подставляет время звонков. Его можно уточнить вручную. На следующем шаге покажем, что изменится.</p>{activeEdit.error && <ErrorState message={activeEdit.error} />}<div className="amse-dialog-actions"><DialogCloseButton type="button" className="secondary" disabled={locked}>Оставить как было</DialogCloseButton><button className="primary" type="submit" disabled={locked || !schedule}>Проверить изменения <ArrowRight size={17} /></button></div></form></Dialog>}

    {activeProposal && <Dialog key={`review:${scope}`} title={activeProposal.title} onClose={() => { if (!busyRef.current) { setProposal(null); setSaveError(''); } }} closeDisabled={locked} wide><div className="amse-review"><div className="amse-review-warning"><ShieldCheck size={22} /><div><strong>Изменится расписание всей группы {group?.name}</strong><p>{formatDate(week)} — {formatDate(addDays(week, 5))} · {pairCount(activeProposal.changes.length)} · время UTC+12</p><p>Правки относятся только к этой неделе и не повторяются на следующих. До сохранения студенты видят прежнее расписание.</p></div></div>{!schedule ? fetchError ? <ErrorState message={fetchError} onRetry={() => setReload(value => value + 1)} /> : <Loading text="Проверяем свежую версию расписания…" /> : <div className="amse-review-list">{preview.map((item, index) => <article key={item.change.id ?? index}><div className="amse-review-chips">{lessonDifferences(item.before, item.change).map(field => <span key={field}>{field}</span>)}</div><div className="amse-before-after"><div><small>Сейчас</small><LessonSummary lesson={item.before} /></div><ArrowRight size={18} aria-hidden="true" /><div><small>После сохранения</small><LessonSummary lesson={item.change} /></div></div></article>)}</div>}{missingChangedLesson && <ErrorState message="Одной из этих пар больше нет в расписании. Закройте предпросмотр и выберите пару заново." />}{schedule && !hasPreviewChanges && <p className="amse-empty">Эти изменения уже есть в расписании. Сохранять повторно не нужно.</p>}{saveError && <ErrorState message={saveError} />}{activeProposal.changes.length === 1 && schedule && !missingChangedLesson && <button type="button" className="text-button amse-revise" disabled={locked} onClick={reviseProposal}><Pencil size={15} /> Вернуться к редактированию</button>}<div className="amse-dialog-actions"><DialogCloseButton type="button" className="secondary" disabled={locked}>Не менять расписание</DialogCloseButton>{activeProposal.conflict ? <button type="button" className="primary" disabled={locked || !schedule || missingChangedLesson || !hasPreviewChanges} onClick={() => { if (schedule) { setProposal({ ...activeProposal, conflict: false, version: schedule.version }); setSaveError(''); } }}>Проверил свежие данные <Check size={17} /></button> : <button type="button" className="primary" disabled={locked || !schedule || missingChangedLesson || !hasPreviewChanges} onClick={() => void save()}>{busy ? 'Сохраняем…' : 'Сохранить для группы'} {!busy && <Check size={17} />}</button>}</div></div></Dialog>}
  </section>;
}
