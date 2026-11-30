'use client';

import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff, Check, Send } from 'lucide-react';
import { errorMessage } from '@/lib/api/client';
import { ErrorState } from '@/components/ui/states';
import './push-settings.css';

type PushStatus = { available: boolean; publicKey: string | null; subscriptions: number; schedulerReady: boolean; endpoints?: string[] };
type BrowserPush = { supported: boolean; appleMobile: boolean; standalone: boolean; permission: NotificationPermission | null };
function browserPush(): BrowserPush {
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return { supported: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window, appleMobile, standalone: window.matchMedia('(display-mode: standalone)').matches || !!(navigator as Navigator & { standalone?: boolean }).standalone, permission: 'Notification' in window ? Notification.permission : null };
}
function applicationKey(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), character => character.charCodeAt(0));
  return bytes.buffer;
}
async function call<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  const response = await fetch(`/api/notifications${path}`, { method: body === undefined ? 'GET' : method, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Не удалось подключить уведомления.');
  return result as T;
}

export function PushSettings({ disabled = false, onBusyChange }: { disabled?: boolean; onBusyChange?: (busy: boolean) => void }) {
  const [status, setStatus] = useState<PushStatus | null>(null), [browser, setBrowser] = useState<BrowserPush | null>(null), [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [success, setSuccess] = useState('');
  const lock = useRef(false), mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const current = browserPush();
    void call<PushStatus>('').then(async result => {
      const registration = current.supported ? await navigator.serviceWorker.getRegistration() : undefined;
      const existing = await registration?.pushManager.getSubscription();
      if (mounted.current) { setStatus(result); setBrowser(current); setSubscription(existing && result.endpoints?.includes(existing.endpoint) ? existing : null); }
    }).catch(err => { if (mounted.current) { setBrowser(current); setError(errorMessage(err)); } });
    return () => { mounted.current = false; };
  }, []);
  const busy = pending || disabled;
  async function perform(work: () => Promise<void>) {
    if (lock.current || busy) return;
    lock.current = true; setPending(true); setError(''); setSuccess(''); onBusyChange?.(true);
    try { await work(); }
    catch (err) { setError(errorMessage(err)); }
    finally { lock.current = false; if (mounted.current) { setPending(false); setBrowser(browserPush()); } onBusyChange?.(false); }
  }
  async function enable() {
    if (!status?.available || !status.publicKey || !browser?.supported) return;
    await perform(async () => {
      // Permission is requested only in response to the explicit button press.
      const permission = await Notification.requestPermission();
      setBrowser(browserPush());
      if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Уведомления запрещены в браузере. Разрешите их в настройках этого сайта и повторите подключение.' : 'Вы не разрешили уведомления. Их можно подключить позже.');
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) throw new Error('Приложение ещё готовится. Обновите страницу и повторите подключение.');
      const existing = await registration.pushManager.getSubscription();
      const next = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(status.publicKey!) });
      try { await call('/subscriptions', next.toJSON()); }
      catch (err) { if (!existing) await next.unsubscribe().catch(() => undefined); throw err; }
      setSubscription(next); setSuccess('Доставка подключена на этом устройстве. Выберите нужные события ниже.');
    });
  }
  async function disable() {
    if (!subscription) return;
    await perform(async () => {
      await call('/subscriptions', { endpoint: subscription.endpoint }, 'DELETE');
      await subscription.unsubscribe(); setSubscription(null); setSuccess('Доставка на этом устройстве выключена. Настройки событий сохранены.');
    });
  }
  async function test() {
    if (!subscription) return;
    await perform(async () => { await call('/test', { endpoint: subscription.endpoint }); setSuccess('Проверочное уведомление отправлено. Оно появится среди уведомлений устройства.'); });
  }
  const appleNeedsInstall = browser?.appleMobile && !browser.standalone;
  const canEnable = !!status?.available && !!status.publicKey && !!browser?.supported && !appleNeedsInstall;
  return <div className="push-settings">
    <div className="push-settings-summary"><span className="push-settings-icon">{subscription ? <Check size={20}/> : <Bell size={20}/>}</span><div><strong>{subscription ? 'Доставка подключена' : 'Уведомления на этом устройстве'}</strong><p>{subscription ? 'Можно получать сообщения, когда приложение закрыто.' : 'Включите доставку и выберите события ниже.'}</p></div></div>
    {appleNeedsInstall ? <p className="push-settings-hint">На iPhone и iPad сначала добавьте «Пары» на экран «Домой» через Safari, затем откройте приложение с его значка и подключите уведомления здесь.</p> : browser && !browser.supported ? <p className="push-settings-hint">Этот браузер не поддерживает push-уведомления. Откройте приложение в актуальном Chrome на Android или установите его на экран «Домой» из Safari на iPhone.</p> : status && !status.available ? <p className="push-settings-hint">Доставка уведомлений пока не подключена на сервере. Настройки событий можно сохранить заранее.</p> : null}
    {browser?.permission === 'denied' && <p className="push-settings-hint">Браузер блокирует уведомления. Разрешите их для этого сайта в настройках браузера или телефона.</p>}
    {status?.available && !status.schedulerReady && <p className="push-settings-hint">Автоматические напоминания о времени пар пока настраиваются. Изменения расписания и отмены можно подключить отдельно.</p>}
    <div className="push-settings-actions">{subscription ? <><button className="secondary" disabled={busy} onClick={() => void test()}><Send size={16}/> Проверить</button><button className="secondary" disabled={busy} onClick={() => void disable()}><BellOff size={16}/> Выключить</button></> : <button className="primary" disabled={busy || !canEnable} aria-busy={pending} onClick={() => void enable()}><Bell size={17}/>{pending ? 'Подключаем…' : 'Включить уведомления'}</button>}</div>
    {error && <ErrorState message={error}/>}
    <p className="push-settings-status" role="status">{success}</p>
    <p className="push-settings-privacy">Разрешение можно отозвать в любой момент. <a href="/privacy">Как используются данные</a></p>
  </div>;
}
