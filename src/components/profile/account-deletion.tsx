'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import type { Profile } from '@/domain/types';
import { clearScheduleSnapshots } from '@/lib/offline';
import { errorMessage } from '@/lib/api/client';
import { Dialog, DialogCloseButton } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/states';
import './account-deletion.css';

export function AccountDeletion({ user, onDeleted }: { user: Profile; onDeleted: () => void }) {
  const [open, setOpen] = useState(false), [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState(''), [error, setError] = useState(''), [pending, setPending] = useState(false);
  const lock = useRef(false);
  if (user.role === 'admin') return null;
  function close() { if (lock.current) return; setOpen(false); setPassword(''); setConfirmation(''); setError(''); }
  async function remove(event: FormEvent) {
    event.preventDefault();
    if (lock.current || confirmation !== user.login) return;
    lock.current = true; setPending(true); setError('');
    try {
      const response = await fetch('/api/account', { method: 'DELETE', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: password, confirmLogin: confirmation }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Не удалось удалить аккаунт.');
      clearScheduleSnapshots();
      try { for (const key of Object.keys(localStorage)) if (key.startsWith('pary:') || key.startsWith('pary-')) localStorage.removeItem(key); } catch { /* Storage may be unavailable in private mode. */ }
      setPassword(''); onDeleted();
    } catch (err) { setError(errorMessage(err)); }
    finally { lock.current = false; setPending(false); }
  }
  return <section className="account-deletion"><button className="account-delete-trigger" onClick={() => setOpen(true)}><Trash2 size={17}/> Удалить мой аккаунт</button>{open && <Dialog title="Удалить аккаунт?" onClose={close} closeDisabled={pending}><div className="account-delete-warning"><Trash2 size={22}/><p>Ваш логин, заметки, отметки посещаемости, настройки уведомлений и сеансы входа будут удалены. Восстановить их через приложение нельзя.</p></div><p className="helper">Общее расписание и аккаунты других пользователей сохранятся.</p><form className="account-delete-form" onSubmit={event => void remove(event)}><fieldset disabled={pending}><label>Действующий пароль<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} maxLength={128} required/></label><label>Введите свой логин: <b>{user.login}</b><input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80} required/></label>{error && <ErrorState message={error}/>}<button className="secondary account-delete-confirm" type="submit" disabled={!password || confirmation !== user.login} aria-busy={pending}>{pending ? 'Удаляем аккаунт…' : 'Удалить аккаунт навсегда'}</button><DialogCloseButton className="secondary" type="button" disabled={pending}>Оставить аккаунт</DialogCloseButton></fieldset></form></Dialog>}</section>;
}
