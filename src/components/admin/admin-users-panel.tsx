'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Copy, KeyRound, RefreshCw, Search, Users } from 'lucide-react';
import type { Group } from '@/domain/types';
import type { AdminAccountRow, AdminUsersReport } from '@/server/services/account-management';
import { TIME_ZONE } from '@/domain/dates';
import { errorMessage } from '@/lib/api/client';
import { Dialog, DialogCloseButton } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/states';
import { GroupPicker } from '@/components/ui/group-picker';
import './admin-users-panel.css';

const registration = (time: number) => new Intl.DateTimeFormat('ru-RU', { timeZone: TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(time);
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Не удалось выполнить запрос.');
  return body as T;
}

export function AdminUsersPanel({ groups }: { groups: Group[] }) {
  const id = useId(), requestPending = useRef(false);
  const [report, setReport] = useState<AdminUsersReport | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [search, setSearch] = useState(''), [group, setGroup] = useState('all'), [sort, setSort] = useState('newest');
  const [target, setTarget] = useState<AdminAccountRow | null>(null), [password, setPassword] = useState(''), [verified, setVerified] = useState(false), [pending, setPending] = useState(false), [recoveryError, setRecoveryError] = useState('');
  const [recovery, setRecovery] = useState<{ login: string; recoveryCode: string; expiresAt: number } | null>(null), [copied, setCopied] = useState(false);
  const reload = useCallback(async () => {
    setLoading(true); setError('');
    try { setReport(await request<AdminUsersReport>('/api/admin/users/report')); }
    catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    let active = true;
    void request<AdminUsersReport>('/api/admin/users/report').then(result => { if (active) { setReport(result); setLoading(false); } }, err => { if (active) { setError(errorMessage(err)); setLoading(false); } });
    return () => { active = false; };
  }, []);
  const filtered = (report?.users ?? []).filter(user => (group === 'all' || user.groupId === group) && `${user.login} ${user.groupName}`.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru'))).sort((a, b) => sort === 'login' ? a.login.localeCompare(b.login, 'ru') : sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'group' ? a.groupName.localeCompare(b.groupName, 'ru', { numeric: true }) || a.login.localeCompare(b.login) : b.createdAt - a.createdAt);
  function openRecovery(user: AdminAccountRow) {
    setTarget(user); setPassword(''); setVerified(false); setRecovery(null); setRecoveryError(''); setCopied(false);
  }
  async function issue(event: FormEvent) {
    event.preventDefault();
    if (!target || requestPending.current || !verified) return;
    requestPending.current = true; setPending(true); setRecoveryError('');
    try {
      const result = await request<{ login: string; recoveryCode: string; expiresAt: number }>(`/api/admin/users/${encodeURIComponent(target.id)}/recovery`, { method: 'POST', body: JSON.stringify({ currentPassword: password, identityVerified: true }) });
      setRecovery(result); setPassword('');
    } catch (err) { setRecoveryError(errorMessage(err)); }
    finally { requestPending.current = false; setPending(false); }
  }
  async function copyRecovery() {
    if (!recovery) return;
    try { await navigator.clipboard.writeText(`Логин: ${recovery.login}\nВременный код восстановления: ${recovery.recoveryCode}\nДействует до ${registration(recovery.expiresAt)} (UTC+12). На экране входа нажмите «Забыли логин или пароль?», введите логин, код и свой новый пароль.`); setCopied(true); }
    catch { setRecoveryError('Не удалось скопировать. Выделите код вручную.'); }
  }
  return <section className="admin-users-panel" aria-labelledby={`${id}-title`}>
    <header className="admin-users-heading"><div><span className="eyebrow">АККАУНТЫ И ГРУППЫ</span><h2 id={`${id}-title`}><Users size={21}/> Пользователи</h2><p>Текущая группа и регистрация по Камчатке · UTC+12</p></div><button className="secondary" disabled={loading} onClick={() => void reload()}><RefreshCw size={16} className={loading ? 'spin' : ''}/> Обновить</button></header>
    {report && <><div className="admin-users-totals"><div><strong>{report.total}</strong><span>Всего аккаунтов</span></div><div><strong>{report.students}</strong><span>Студентов</span></div><div><strong>{report.admins}</strong><span>Администраторов</span></div></div><div className="admin-users-groups" aria-label="Количество аккаунтов по группам">{report.groups.filter(item => item.count > 0).map(item => <button key={item.id} type="button" aria-pressed={group === item.id} onClick={() => setGroup(group === item.id ? 'all' : item.id)}>{item.name}<b>{item.count}</b></button>)}</div></>}
    <div className="admin-users-filters"><label className="admin-users-search"><Search size={18}/><span className="sr-only">Найти логин или группу</span><input type="search" placeholder="Логин или группа" value={search} onChange={event => setSearch(event.target.value)}/></label><GroupPicker groups={[{ id: 'all', name: 'Все группы' }, ...groups]} value={group} onChange={setGroup} label="Фильтр по группе"/><label className="admin-users-sort"><span className="sr-only">Сортировка пользователей</span><select value={sort} onChange={event => setSort(event.target.value)}><option value="newest">Сначала новые</option><option value="oldest">Сначала ранние</option><option value="login">По логину</option><option value="group">По группе</option></select></label></div>
    {error && <ErrorState message={error} onRetry={() => void reload()}/>}
    <p className="admin-users-count" role="status">{loading && !report ? 'Загружаем пользователей…' : `Найдено: ${filtered.length}`}</p>
    <div className="admin-users-table-wrap"><table className="admin-users-table"><thead><tr><th>Логин</th><th>Группа</th><th>Дата и время регистрации</th><th><span className="sr-only">Помощь со входом</span></th></tr></thead><tbody>{filtered.map(user => <tr key={user.id}><td><strong>{user.login}</strong>{user.role === 'admin' && <small>Администратор</small>}</td><td>{user.groupName}</td><td>{registration(user.createdAt)}</td><td>{user.role === 'student' && <button className="secondary admin-users-recovery" onClick={() => openRecovery(user)} aria-label={`Восстановить доступ: ${user.login}`}><KeyRound size={15}/><span>Помочь войти</span></button>}</td></tr>)}</tbody></table></div>
    {!loading && report && filtered.length === 0 && <p className="helper">По этому запросу аккаунты не найдены.</p>}
    <p className="helper">Это количество аккаунтов. Один человек может зарегистрировать несколько. Пароли, личные заметки и посещаемость здесь не показываются.</p>
    {target && <Dialog title="Помочь восстановить доступ" closeDisabled={pending} onClose={() => { setTarget(null); setPassword(''); setRecovery(null); }}>
      <div className="admin-recovery-summary"><b>{target.login}</b><span>{target.groupName}</span></div>
      {recovery ? <div className="admin-recovery-result"><p>Передайте код этому пользователю лично. Он действует 30 минут, используется один раз и позволяет человеку самому задать новый пароль.</p><code>{recovery.recoveryCode}</code><p>Действует до {registration(recovery.expiresAt)} · UTC+12</p><button className="primary" onClick={() => void copyRecovery()}><Copy size={17}/>{copied ? 'Скопировано' : 'Скопировать инструкцию'}</button><p className="helper">Старые сеансы входа завершены. Не публикуйте этот код в общем чате.</p><DialogCloseButton className="secondary">Готово</DialogCloseButton></div> : <form className="admin-recovery-form" onSubmit={event => void issue(event)}><p>Сначала свяжитесь с владельцем аккаунта и убедитесь, что восстанавливаете доступ нужному человеку.</p><fieldset disabled={pending}><label className="admin-recovery-check"><input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} required/><span>Я проверил личность владельца этого аккаунта</span></label><label>Ваш пароль администратора<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} maxLength={128} required/></label><p className="helper">Будет выдан временный код на 30 минут. Все текущие сеансы пользователя завершатся.</p><button className="primary" disabled={!verified || !password} aria-busy={pending}>{pending ? 'Создаём код…' : 'Выдать временный код'}</button></fieldset></form>}
      {recoveryError && <ErrorState message={recoveryError}/>}
    </Dialog>}
  </section>;
}
