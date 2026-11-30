'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Download, MoreHorizontal, Share } from 'lucide-react';
import { registerServiceWorker } from '@/lib/pwa/register';
import { getInstallConfirmed, getInstallPrompt, getServerInstallConfirmed, getServerInstallPrompt, requestInstall, subscribeInstallPrompt } from '@/lib/pwa/install';
import { Dialog, DialogCloseButton } from '@/components/ui/dialog';
import { PWA_REMINDER_DELAY, readPwaInstallOfferTime, readPwaInstalledOnDevice, readPwaReminderPreference, rememberPwaInstallOffer, rememberPwaInstalledOnDevice, savePwaReminderPreference, shouldShowPwaReminder } from '@/lib/ui/pwa-reminder';
import './pwa-install.css';

const subscribePlatform = () => () => {};
const serverPlatform = () => false;
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/.test(navigator.userAgent);
const isStandaloneLaunch = () => window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
const isStandalone = () => isStandaloneLaunch() || window.matchMedia('(display-mode: fullscreen)').matches;
function subscribeStandalone(callback: () => void) {
  const display = window.matchMedia('(display-mode: standalone)');
  const fullscreen = window.matchMedia('(display-mode: fullscreen)');
  display.addEventListener('change', callback);
  fullscreen.addEventListener('change', callback);
  return () => { display.removeEventListener('change', callback); fullscreen.removeEventListener('change', callback); };
}

export function usePwaInstalled() {
  const confirmed = useSyncExternalStore(subscribeInstallPrompt, getInstallConfirmed, getServerInstallConfirmed);
  const standalone = useSyncExternalStore(subscribeStandalone, isStandalone, serverPlatform);
  return confirmed || standalone;
}

export function PwaSupport({ className = '', registerOnly = false, onboarding = false, reminderUserId }: { className?: string; registerOnly?: boolean; onboarding?: boolean; reminderUserId?: string }) {
  const prompt = useSyncExternalStore(subscribeInstallPrompt, getInstallPrompt, getServerInstallPrompt);
  const ios = useSyncExternalStore(subscribePlatform, isIos, serverPlatform);
  const android = useSyncExternalStore(subscribePlatform, isAndroid, serverPlatform);
  const installed = usePwaInstalled();
  const [instruction, setInstruction] = useState(onboarding);
  const [installing, setInstalling] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void registerServiceWorker();
  }, []);
  useEffect(() => {
    // The registration offer already asked: let a week pass before asking again.
    if (onboarding) rememberPwaInstallOffer();
  }, [onboarding]);
  useEffect(() => {
    if (installed && (getInstallConfirmed() || isStandaloneLaunch())) rememberPwaInstalledOnDevice();
  }, [installed]);
  const install = async () => {
    if (!prompt || installing) return;
    setError('');
    setInstalling(true);
    // A profile-initiated native prompt takes priority over the shell reminder.
    rememberPwaInstallOffer();
    try { const outcome = await requestInstall(prompt); setWaiting(outcome === 'accepted'); if (outcome === 'dismissed') setInstruction(true); }
    catch { setError('Браузер не смог открыть установку. Добавьте «Пары» через его меню.'); setInstruction(true); }
    finally { setInstalling(false); }
  };
  if (registerOnly) return reminderUserId && !installed ? <PwaInstallReminder key={reminderUserId} userId={reminderUserId}/> : null;
  if (installed && !onboarding) return null;
  if (installed) return <div className={`pwa-install-confirmed ${className}`} role="status"><Check size={20} aria-hidden="true" /><p>«Пары» добавлены. Открывайте расписание через значок приложения.</p></div>;
  return <div className={`pwa-install-support ${onboarding ? 'pwa-install-onboarding' : ''} ${className}`}>
    {prompt ? <button type="button" onClick={() => void install()} disabled={installing} className={onboarding ? 'primary' : 'pwa-install'}><Download size={18} aria-hidden="true" />{installing ? 'Открываем установку…' : 'Добавить «Пары» на главный экран'}</button> : !onboarding && <button type="button" onClick={() => setInstruction(value => !value)} aria-expanded={instruction} className="pwa-install">{ios ? <Share size={18} aria-hidden="true" /> : <Download size={18} aria-hidden="true" />}Добавить «Пары» на главный экран</button>}
    {waiting && <p className="pwa-help" role="status">Запрос передан браузеру. Когда появится значок «Пары», открывайте расписание через него.</p>}
    {instruction && <div className="pwa-install-guide">
      <h2>{prompt ? 'Можно также добавить вручную' : ios ? 'На iPhone и iPad' : android ? 'На Android' : 'Через меню браузера'}</h2>
      {ios ? <ol><li>Откройте этот сайт в Safari.</li><li>Нажмите <Share size={15} aria-hidden="true" /> «Поделиться» (при необходимости сначала откройте меню страницы).</li><li>Выберите «На экран Домой», затем «Добавить». Если есть переключатель «Открывать как веб-приложение», оставьте его включённым.</li></ol> : android ? <ol><li>Откройте этот сайт в Chrome.</li><li>Нажмите меню <MoreHorizontal size={16} aria-hidden="true" /> рядом с адресной строкой.</li><li>Выберите «Установить и создать ярлык» → «Установить». В другой версии браузера пункт может называться «Добавить на главный экран».</li><li>Подтвердите добавление приложения.</li></ol> : <ol><li>В Chrome или Edge откройте меню рядом с адресной строкой и найдите «Установить приложение» или «Установить Пары».</li><li>Подтвердите установку. На телефоне откройте этот же сайт в Chrome (Android) или Safari (iPhone).</li></ol>}
      {!prompt && <p className="pwa-help">Если пункта установки нет, можно пока пользоваться сайтом. Подсказка останется в профиле.</p>}
    </div>}
    {error && <p className="pwa-help" role="status">{error}</p>}
  </div>;
}

// Also limits reminders for the current document when browser storage is denied.
const offeredUsers = new Set<string>();
function PwaInstallReminder({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const shown = useRef(false);
  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 760px)');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { clearTimeout(timer); timer = undefined; };
    const schedule = () => {
      cancel();
      if (shown.current || offeredUsers.has(userId) || !mobile.matches || document.visibilityState !== 'visible' || !document.hasFocus()) return;
      if (!shouldShowPwaReminder(readPwaReminderPreference(userId), Date.now(), isStandalone() || getInstallConfirmed() || readPwaInstalledOnDevice(), readPwaInstallOfferTime())) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!mobile.matches || document.visibilityState !== 'visible' || !document.hasFocus() || isStandalone() || getInstallConfirmed() || readPwaInstalledOnDevice()) return;
        // A lesson, group selector, or another dialog keeps priority.
        if (document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]')) { schedule(); return; }
        const preference = readPwaReminderPreference(userId);
        if (!shouldShowPwaReminder(preference, Date.now(), false, readPwaInstallOfferTime())) return;
        shown.current = true;
        offeredUsers.add(userId);
        savePwaReminderPreference(userId, { ...preference, lastShownAt: Date.now() });
        setOpen(true);
      }, PWA_REMINDER_DELAY);
    };
    const visibility = () => { if (document.visibilityState === 'visible') schedule(); else cancel(); };
    schedule();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', schedule);
    window.addEventListener('blur', cancel);
    mobile.addEventListener('change', schedule);
    return () => {
      cancel();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', schedule);
      window.removeEventListener('blur', cancel);
      mobile.removeEventListener('change', schedule);
    };
  }, [userId]);

  function changePreference(disabled: boolean) {
    setDontShowAgain(disabled);
    savePwaReminderPreference(userId, { ...readPwaReminderPreference(userId), disabled, lastShownAt: Date.now() });
  }
  function close() {
    // The checkbox saves immediately; retain an opt-out set in another tab too.
    savePwaReminderPreference(userId, { ...readPwaReminderPreference(userId), lastShownAt: Date.now() });
    setOpen(false);
  }
  if (!open) return null;
  return <Dialog title="Пары на главном экране" onClose={close}>
    <div className="pwa-reminder">
      <p className="pwa-reminder-copy">Добавьте значок на телефон, чтобы открывать расписание в одно касание.</p>
      <div className="pwa-install-preview" aria-hidden="true"><span className="brand-mark">п</span><div><strong>Пары</strong><small>Расписание всегда под рукой</small></div></div>
      <PwaSupport onboarding/>
      <label className="pwa-reminder-preference"><input type="checkbox" checked={dontShowAgain} onChange={event => changePreference(event.target.checked)}/><span>Больше не показывать</span></label>
      <DialogCloseButton type="button" className="secondary pwa-reminder-later">Позже</DialogCloseButton>
    </div>
  </Dialog>;
}
