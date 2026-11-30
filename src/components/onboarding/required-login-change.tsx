'use client';

import { useState, type FormEvent } from 'react';
import { AlertCircle } from 'lucide-react';
import type { Preferences, Profile } from '@/domain/types';
import { ApiError, api, errorMessage } from '@/lib/api/client';
import { NewLoginField } from '@/components/ui/new-login-field';
import { ErrorState } from '@/components/ui/states';
import './required-login-change.css';

export function RequiredLoginChange({ currentLogin, onComplete, onLogout }: {
  currentLogin: string;
  onComplete: (user: Profile, preferences: Preferences) => void;
  onLogout: () => void;
}) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState<'save' | 'logout' | null>(null);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending('save');
    setError('');
    try {
      const result = await api.changeCredentials({ login: login.trim(), currentPassword: password });
      setPassword('');
      onComplete(result.user, result.preferences);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UNAUTHORIZED') onLogout();
      else setError(errorMessage(err));
    } finally {
      setPending(null);
    }
  }

  async function logout() {
    if (pending) return;
    setPending('logout');
    setError('');
    try {
      await api.logout();
      onLogout();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(null);
    }
  }

  return <main className="welcome-shell">
    <header className="brand"><span className="brand-mark" aria-label="Пары">п</span></header>
    <section className="onboarding-content" aria-labelledby="required-login-title">
      <div className="required-login-notice">
        <AlertCircle size={23} aria-hidden="true"/>
        <div>
          <h1 id="required-login-title">Измените логин</h1>
          <p>Чтобы открыть приложение, придумайте новый логин и запомните или сохраните его для следующего входа.</p>
        </div>
      </div>
      <form className="form-stack" onSubmit={event => void submit(event)}>
        <fieldset disabled={pending !== null}>
          <NewLoginField label="Новый логин" value={login} onChange={setLogin}/>
          <label>Текущий пароль
            <input name="current-password" type="password" autoComplete="current-password"
              value={password} onChange={event => setPassword(event.target.value)} maxLength={128} required/>
          </label>
          {error && <ErrorState message={error}/>}
          <button className="primary" type="submit" aria-busy={pending === 'save'}>
            {pending === 'save' ? 'Сохраняем…' : 'Сохранить логин и продолжить'}
          </button>
        </fieldset>
      </form>
      <p className="required-login-help">Текущий логин для восстановления <strong>{currentLogin}</strong></p>
      <p className="required-login-help">Забыли пароль? Сохраните текущий логин. Затем выйдите и воспользуйтесь кодом восстановления или напишите администратору <a className="support-contact-link" href="https://t.me/Artyomtono" target="_blank" rel="noopener noreferrer">@Artyomtono</a>.</p>
      <button className="text-button centered" type="button" disabled={pending !== null} onClick={() => void logout()}>
        {pending === 'logout' ? 'Выходим…' : 'Выйти из профиля'}
      </button>
    </section>
  </main>;
}
