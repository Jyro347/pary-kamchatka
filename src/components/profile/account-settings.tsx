'use client';

import { useId, useState, type FormEvent, type RefObject } from 'react';
import { ChevronDown, KeyRound, LoaderCircle, LockKeyhole, UserRound } from 'lucide-react';
import type { Preferences, Profile } from '@/domain/types';
import { api, errorMessage } from '@/lib/api/client';
import { ErrorState } from '@/components/ui/states';
import { NewLoginField } from '@/components/ui/new-login-field';
import { RecoveryCodeCard } from './recovery-code-card';
import './account-settings.css';

type AccountAction = 'login' | 'password' | 'recovery';
const actions = [
  { id: 'login', title: 'Сменить логин', detail: 'Понадобится действующий пароль', icon: UserRound },
  { id: 'password', title: 'Сменить пароль', detail: 'Понадобится действующий пароль', icon: LockKeyhole },
  { id: 'recovery', title: 'Код восстановления', detail: 'Сохраните на случай, если забудете пароль', icon: KeyRound },
] as const;

export function AccountSettings({ user, onUpdate, isBusy, pendingLockRef, onPendingChange }: {
  user: Profile;
  onUpdate: (user: Profile, preferences: Preferences) => void;
  isBusy: boolean;
  pendingLockRef: RefObject<boolean>;
  onPendingChange: (pending: boolean) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState<AccountAction | null>(null);
  const [login, setLogin] = useState(user.login);
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const busy = pending || isBusy;

  function choose(action: AccountAction) {
    if (pendingLockRef.current || busy) return;
    setOpen(value => value === action ? null : action);
    setLogin(user.login);
    setCurrentPassword('');
    setPassword('');
    setConfirm('');
    setError('');
    setSuccess('');
  }

  async function submit(event: FormEvent, action: AccountAction) {
    event.preventDefault();
    if (pendingLockRef.current || busy) return;
    if (action === 'password' && password !== confirm) {
      setError('Пароли не совпадают. Проверьте повторный ввод.');
      return;
    }
    if (action === 'login' && login.trim().toUpperCase() === user.login) {
      setError('Введите новый логин.');
      return;
    }
    pendingLockRef.current = true;
    onPendingChange(true);
    setPending(true);
    setError('');
    setSuccess('');
    try {
      if (action === 'recovery') {
        const result = await api.issueRecoveryCode({ currentPassword });
        setRecoveryCode(result.recoveryCode);
        setSuccess('Новый код готов. Сохраните его перед уходом с этой страницы.');
      } else {
        const result = await api.changeCredentials(action === 'login'
          ? { currentPassword, login: login.trim() }
          : { currentPassword, password, passwordConfirm: confirm });
        onUpdate(result.user, result.preferences);
        setLogin(result.user.login);
        setSuccess(action === 'login'
          ? 'Логин изменён. Для следующего входа используйте новый логин.'
          : 'Пароль изменён. На остальных устройствах нужно войти заново.');
      }
      setCurrentPassword('');
      setPassword('');
      setConfirm('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      pendingLockRef.current = false;
      onPendingChange(false);
      setPending(false);
    }
  }

  return <section className="profile-section account-settings">
    <div className="section-caption"><h2>Доступ к профилю</h2></div>
    <div className="account-settings-list">
      {actions.map(({ id: action, title, detail, icon: Icon }) => {
        const expanded = open === action;
        const panelId = `${id}-${action}`;
        return <div className="account-setting" key={action} data-open={expanded}>
          <button className="account-setting-trigger" type="button" aria-expanded={expanded} aria-controls={panelId} disabled={busy} onClick={() => choose(action)}>
            <span className="setting-icon"><Icon size={19} aria-hidden="true"/></span>
            <span className="account-setting-heading"><strong>{title}</strong><small>{detail}</small></span>
            <ChevronDown className="account-setting-chevron" size={18} aria-hidden="true"/>
          </button>
          <div id={panelId} className="account-setting-collapse" aria-hidden={!expanded} inert={!expanded}>
            <div className="account-setting-inner">
              <form className="account-setting-form" onSubmit={event => void submit(event, action)}>
                <fieldset disabled={busy}>
                  {action === 'login' && <NewLoginField label="Новый логин" value={expanded ? login : user.login} onChange={setLogin}/>}
                  {action !== 'login' && <input type="hidden" name="username" autoComplete="username" value={user.login}/>}
                  <label>Действующий пароль<input name="current-password" type="password" value={expanded ? currentPassword : ''} onChange={event => setCurrentPassword(event.target.value)} autoComplete="current-password" required maxLength={128}/></label>
                  {action === 'password' && <>
                    <label>Новый пароль<input name="new-password" type="password" value={expanded ? password : ''} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={8} maxLength={128} required/></label>
                    <label>Повторите новый пароль<input name="password-confirm" type="password" value={expanded ? confirm : ''} onChange={event => setConfirm(event.target.value)} autoComplete="new-password" minLength={8} maxLength={128} required/></label>
                    <p className="helper">Другие устройства выйдут из профиля. Здесь вы останетесь в приложении.</p>
                  </>}
                  {action === 'recovery' && <p className="helper">Получите код заранее. При забытом пароле введите его на экране входа. Создание нового кода заменит предыдущий.</p>}
                  {expanded && error && <ErrorState message={error}/>}
                  <button type="submit" className="primary account-save" aria-busy={expanded && pending}>
                    <span>{action === 'login' ? 'Сохранить логин' : action === 'password' ? 'Сохранить пароль' : 'Получить новый код'}</span>
                    <LoaderCircle className="spin account-save-spinner" size={18} aria-hidden="true"/>
                  </button>
                </fieldset>
                {expanded && <p className="success-text account-action-status" role="status">{success}</p>}
              </form>
              {action === 'recovery' && recoveryCode && <RecoveryCodeCard key={`${user.login}:${recoveryCode}`} login={user.login} recoveryCode={recoveryCode}/>}
            </div>
          </div>
        </div>;
      })}
    </div>
    <p className="helper">Если забыли пароль, используйте сохранённый код на экране входа. Если кода нет, администратор после проверки личности выдаст временный одноразовый код. Связаться в Telegram: <a className="support-contact-link" href="https://t.me/Artyomtono" target="_blank" rel="noopener noreferrer">@Artyomtono</a>.</p>
  </section>;
}
