'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DatabaseBackup, Download, ShieldCheck } from 'lucide-react';
import { TIME_ZONE } from '@/domain/dates';
import { Dialog, DialogCloseButton } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/states';
import './backup-panel.css';
type Status = { available: boolean; lastBackup: { createdAt: number; bytes: number; fingerprint: string } | null; restorationVerifiedAt: string | null; initialBackupAt: string | null };
const stamp = (value: string | number) => new Intl.DateTimeFormat('ru-RU', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
export function BackupPanel() {
  const [status, setStatus] = useState<Status | null>(null), [open, setOpen] = useState(false), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const lock = useRef(false);
  async function load() { const response = await fetch('/api/admin/backups', { cache: 'no-store' }); if (response.ok) setStatus(await response.json()); }
  useEffect(() => {
    const controller=new AbortController();
    void fetch('/api/admin/backups',{cache:'no-store',signal:controller.signal})
      .then(response=>response.ok?response.json():null)
      .then(value=>{if(value&&!controller.signal.aborted)setStatus(value);})
      .catch(()=>undefined);
    return ()=>controller.abort();
  }, []);
  function close() { if (lock.current) return; setOpen(false); setPassword(''); setError(''); }
  async function download(event: FormEvent) {
    event.preventDefault(); if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const response = await fetch('/api/admin/backups', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: password }) });
      if (!response.ok) { const data = await response.json(); throw new Error(data.error || 'Не удалось создать копию.'); }
      const url = URL.createObjectURL(await response.blob()), link = document.createElement('a');
      link.href = url; link.download = `pary-backup-${new Date().toISOString().slice(0, 10)}.parybackup`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setPassword(''); setOpen(false); setNotice('Зашифрованная копия скачана. Сохраните её отдельно от компьютера с ключом восстановления.'); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось создать копию.'); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className="backup-panel"><header><div><span className="eyebrow">СОХРАННОСТЬ ДАННЫХ</span><h2><DatabaseBackup size={22}/> Резервные копии</h2><p>Расписание, аккаунты и личные записи в одном зашифрованном файле.</p></div><button className="secondary" disabled={!status?.available} onClick={() => { setError(''); setOpen(true); }}><Download size={17}/> Скачать копию</button></header><div className="backup-panel-status"><ShieldCheck size={20}/><div><strong>{status?.restorationVerifiedAt ? 'Восстановление проверено' : 'Копия защищена отдельным ключом'}</strong><p>{status?.restorationVerifiedAt ? `${stamp(status.restorationVerifiedAt)} · UTC+12` : 'Ключ хранится у владельца отдельно от файла.'}</p></div></div><p className="helper">{status?.lastBackup ? `Последняя скачанная копия: ${stamp(status.lastBackup.createdAt)} · UTC+12` : status?.initialBackupAt ? `Перед обновлением создана копия: ${stamp(status.initialBackupAt)} · UTC+12` : 'После скачивания здесь появится время создания копии.'}</p><p className="helper">Копия содержит личные данные, поэтому для скачивания нужен ваш пароль. Для восстановления используется отдельная новая база. Облачное хранение копий Turso управляется отдельно.</p>{notice && <p className="success-text" role="status">{notice}</p>}{open && <Dialog title="Скачать резервную копию" onClose={close} closeDisabled={busy}><form className="backup-download-form" onSubmit={event => void download(event)}><p>Подтвердите свой пароль администратора. Будет скачан зашифрованный файл со всеми данными приложения.</p><label>Текущий пароль<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required maxLength={128} disabled={busy}/></label>{error && <ErrorState message={error}/>}<button className="primary" disabled={busy || !password}>{busy ? 'Создаём копию…' : 'Создать и скачать'}</button><DialogCloseButton className="secondary" type="button" disabled={busy}>Закрыть</DialogCloseButton></form></Dialog>}</section>;
}
