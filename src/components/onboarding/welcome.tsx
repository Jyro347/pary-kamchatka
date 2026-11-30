'use client';

import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowLeft, Check, Copy, ShieldCheck, Smartphone, Eye, EyeOff, KeyRound, LoaderCircle } from 'lucide-react';
import type { Group, Profile, Preferences } from '@/domain/types';
import { transitionUI } from '@/lib/ui/transition';
import { api, errorMessage } from '@/lib/api/client';
import { ErrorState } from '@/components/ui/states';
import { PwaSupport, usePwaInstalled } from '@/components/pwa/PwaSupport';
import { RecoveryCodeCard } from '@/components/profile/recovery-code-card';
import { GroupPicker } from '@/components/ui/group-picker';
import { NewLoginField } from '@/components/ui/new-login-field';

type Step = 'welcome' | 'register' | 'login' | 'created' | 'install' | 'recovery' | 'recovered';
type CreatedProfile = { user: Profile; preferences: Preferences; recoveryCode: string };

export function Welcome({ groups, onComplete }: { groups: Group[]; onComplete: (user: Profile, preferences: Preferences) => void }) {
  const [step, setStep] = useState<Step>('welcome');
  const [group, setGroup] = useState(groups[0]?.id || '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [login, setLogin] = useState('');
  const [registrationLogin, setRegistrationLogin] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newRecoveryCode, setNewRecoveryCode] = useState('');
  const [website, setWebsite] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [created, setCreated] = useState<CreatedProfile | null>(null);
  const requestPending = useRef(false);
  const installed = usePwaInstalled();

  function clearSecrets() {
    setPassword('');
    setConfirm('');
    setRecoveryCode('');
    setNewRecoveryCode('');
    setVisible(false);
  }

  function next(target: Step) {
    if (requestPending.current) return;
    transitionUI(() => {
      setStep(target);
      setError('');
      clearSecrets();
      setCopied(false);
      setWebsite('');
      if (target !== 'created' && target !== 'install') setCreated(null);
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (requestPending.current) return;
    if (step !== 'login' && password !== confirm) {
      setError('Пароли не совпадают. Проверьте повторный ввод.');
      return;
    }
    requestPending.current = true;
    setError('');
    setBusy(true);
    try {
      if (step === 'login') {
        const result = await api.login(login.trim(), password);
        clearSecrets();
        onComplete(result.user, result.preferences);
      } else if (step === 'recovery') {
        const result = await api.recoverPassword({ login: login.trim(), recoveryCode: recoveryCode.trim(), password, passwordConfirm: confirm });
        setPassword('');
        setConfirm('');
        setRecoveryCode('');
        setVisible(false);
        setNewRecoveryCode(result.recoveryCode);
        transitionUI(() => setStep('recovered'));
      } else {
        const result = await api.register({ groupId: group, login: registrationLogin.trim(), password, passwordConfirm: confirm, website });
        setCreated(result);
        setPassword('');
        setConfirm('');
        setVisible(false);
        transitionUI(() => setStep('created'));
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      requestPending.current = false;
      setBusy(false);
    }
  }

  async function copyLogin() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.user.login);
      setCopied(true);
    } catch {
      setError('Не удалось скопировать. Сохраните логин вручную или скачайте файл ниже.');
    }
  }

  function savedProfile() {
    if (!created) return;
    if (installed) onComplete(created.user, created.preferences);
    else {
      setCreated({ ...created, recoveryCode: '' });
      next('install');
    }
  }

  return <main className="welcome-shell">
    <PwaSupport registerOnly/>
    <header className="brand"><span className="brand-mark">п</span><span>пары<span className="brand-dot">.</span></span><span className="brand-caption">IT-КОЛЛЕДЖ</span></header>
    {step === 'welcome' ? <>
      <div className="welcome-copy"><span className="eyebrow">МЕНЬШЕ ХАОСА. БОЛЬШЕ ЯСНОСТИ.</span><h1>Всё по<br/><span>расписанию.</span></h1><p>Расписание, изменения и личные заметки.<br/>Всё важное для колледжа — в одном месте.</p></div>
      <div className="welcome-actions"><button className="primary" onClick={() => next('register')}>Создать профиль <ArrowRight size={20}/></button><button className="secondary" onClick={() => next('login')}>У меня уже есть профиль</button></div>
      <div className="welcome-footer"><ShieldCheck size={15}/><span>Без почты и лишних данных</span></div>
    </> : step === 'created' ? <section key={step} className="onboarding-content">
      <span className="success-orb"><Check size={36}/></span><span className="eyebrow">ГОТОВО К НОВОМУ СЕМЕСТРУ</span><h1>Профиль создан</h1><p>Сохраните данные, чтобы всегда иметь доступ к расписанию.</p>
      <div className="login-ticket"><small>ВАШ ЛОГИН</small><strong>{created?.user.login}</strong><button className="text-button" onClick={() => void copyLogin()}>{copied ? <Check size={17}/> : <Copy size={17}/>} {copied ? 'Скопировано' : 'Скопировать логин'}</button></div>
      {created && <RecoveryCodeCard login={created.user.login} recoveryCode={created.recoveryCode}/>}
      <p className="muted">Для обычного входа нужны логин и пароль. Код понадобится, если пароль забудется.</p>
      {error && <ErrorState message={error}/>}
      <button className="primary" onClick={savedProfile}>Я сохранил логин и код <ArrowRight size={20}/></button>
    </section> : step === 'recovered' ? <section key={step} className="onboarding-content">
      <span className="success-orb"><KeyRound size={33}/></span><span className="eyebrow">ДОСТУП ВОССТАНОВЛЕН</span><h1>Пароль обновлён</h1><p>Прежний код использован. Сохраните новый, затем войдите с новым паролем.</p>
      <RecoveryCodeCard login={login.trim().toUpperCase()} recoveryCode={newRecoveryCode}/>
      <p className="muted">Вы вышли из профиля на всех устройствах. Расписание и личные записи сохранены.</p>
      <button className="primary" onClick={() => next('login')}>Код сохранён, перейти ко входу <ArrowRight size={20}/></button>
    </section> : step === 'install' ? <section key={step} className="onboarding-content">
      <span className="success-orb"><Smartphone size={32}/></span><span className="eyebrow">РАСПИСАНИЕ В ОДНО КАСАНИЕ</span><h1>{installed ? '«Пары» теперь под рукой' : 'Добавьте «Пары» на главный экран'}</h1><p>На телефоне появится значок приложения. Нажмите на него — и сразу откроется расписание.</p>
      <div className="pwa-install-preview" aria-hidden="true"><span className="brand-mark">п</span><div><strong>Пары</strong><small>Ваше расписание под рукой</small></div></div>
      <PwaSupport onboarding/>
      <div className="pwa-onboarding-actions"><button className={installed ? 'primary' : 'secondary'} onClick={() => created && onComplete(created.user, created.preferences)}>{installed ? 'Открыть расписание' : 'Пропустить и открыть расписание'} <ArrowRight size={18}/></button></div>
    </section> : <section key={step} className="onboarding-content">
      <button className="back-button" disabled={busy} onClick={() => next(step === 'recovery' ? 'login' : 'welcome')}><ArrowLeft size={19}/> Назад</button>
      <span className="eyebrow">{step === 'login' ? 'С ВОЗВРАЩЕНИЕМ' : step === 'recovery' ? 'ВОЗВРАЩАЕМ ДОСТУП' : 'ПЕРВЫЙ ШАГ'}</span>
      <h1>{step === 'login' ? 'Добро пожаловать' : step === 'recovery' ? 'Вернуть доступ' : 'Создать профиль'}</h1>
      <p>{step === 'login' ? 'Введите сохранённый логин и пароль.' : step === 'recovery' ? 'Введите логин, сохранённый код восстановления и новый пароль.' : 'Выберите группу и придумайте логин, который сможете вспомнить при следующем входе.'}</p>
      {step === 'recovery' && <div className="info-box onboarding-security-hint">Если не помните логин или у вас нет кода, напишите администратору <a className="support-contact-link" href="https://t.me/Artyomtono" target="_blank" rel="noopener noreferrer">@Artyomtono</a> в Telegram. Укажите свою учебную группу. Администратор поможет, если сможет подтвердить, какой профиль принадлежит вам.</div>}
      <form onSubmit={event => void submit(event)} className="form-stack">
        <fieldset disabled={busy}>
          {step === 'register' ? <><div className="onboarding-group-field"><label htmlFor="registration-group">Учебная группа</label><GroupPicker id="registration-group" groups={groups} value={group} onChange={setGroup} disabled={busy}/></div><NewLoginField label="Логин" value={registrationLogin} onChange={setRegistrationLogin}/></>
            : <label>Логин<input name="username" value={login} onChange={event => setLogin(event.target.value)} placeholder="26IB-K7F4-Q2" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={80}/></label>}
          {step === 'register' && <div className="onboarding-anti-spam" aria-hidden="true"><label htmlFor="contact-website">Website</label><input id="contact-website" name="contact_website" type="text" value={website} onChange={event => setWebsite(event.target.value)} autoComplete="off" tabIndex={-1}/></div>}
          {step === 'recovery' && <label>Код восстановления<input name="recovery-code" value={recoveryCode} onChange={event => setRecoveryCode(event.target.value)} placeholder="Код из сохранённого файла" autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={100}/></label>}
          <label>{step === 'recovery' ? 'Новый пароль' : 'Пароль'}<div className="password-input"><input name={step === 'login' ? 'current-password' : 'new-password'} type={visible ? 'text' : 'password'} value={password} onChange={event => setPassword(event.target.value)} placeholder="Не менее 8 символов" minLength={step === 'login' ? undefined : 8} maxLength={128} autoComplete={step === 'login' ? 'current-password' : 'new-password'} required/><button type="button" aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setVisible(value => !value)}>{visible ? <EyeOff size={19}/> : <Eye size={19}/>}</button></div></label>
          {step !== 'login' && <label>Повторите {step === 'recovery' ? 'новый пароль' : 'пароль'}<input name="password-confirm" type={visible ? 'text' : 'password'} value={confirm} onChange={event => setConfirm(event.target.value)} minLength={8} maxLength={128} autoComplete="new-password" required/></label>}
          {error && <ErrorState message={error}/>}
          <button disabled={busy} aria-busy={busy} className="primary onboarding-submit" type="submit"><span>{step === 'login' ? 'Войти' : step === 'recovery' ? 'Обновить пароль' : 'Создать профиль'}</span><ArrowRight className="onboarding-submit-arrow" size={20}/><LoaderCircle className="spin" size={19} aria-hidden="true"/></button>
        </fieldset>
      </form>
      {step === 'login' && <button className="text-button onboarding-forgot" disabled={busy} onClick={() => next('recovery')}>Забыли логин или пароль?</button>}
      {step !== 'recovery' && <button className="text-button centered" disabled={busy} onClick={() => next(step === 'login' ? 'register' : 'login')}>{step === 'login' ? 'Ещё нет профиля? Создать' : 'Уже есть профиль? Войти'}</button>}
    </section>}
  </main>;
}
