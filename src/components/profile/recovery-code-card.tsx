'use client';

import { useState } from 'react';
import { Check, Copy, Download, KeyRound } from 'lucide-react';
import { ErrorState } from '@/components/ui/states';
import './account-settings.css';

export function RecoveryCodeCard({ login, recoveryCode }: { login: string; recoveryCode: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  function contents() {
    return `Пары — доступ к профилю\nЛогин: ${login}\nКод восстановления: ${recoveryCode}\n\nХраните этот файл в безопасном месте. Код позволяет сменить пароль. После использования код заменяется новым.\n`;
  }

  async function copy() {
    setError('');
    try {
      await navigator.clipboard.writeText(contents());
      setCopied(true);
    } catch {
      setError('Не удалось скопировать. Скачайте файл или сохраните код вручную.');
    }
  }

  function download() {
    setError('');
    const url = URL.createObjectURL(new Blob([contents()], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'pary-recovery.txt';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return <div className="recovery-code-card">
    <div className="recovery-code-caption"><KeyRound size={18} aria-hidden="true"/><span>КОД ВОССТАНОВЛЕНИЯ</span></div>
    <code className="recovery-code-value">{recoveryCode}</code>
    <p>Сохраните вместе с логином <strong>{login}</strong>. Код показывается только сейчас и позволяет сменить забытый пароль.</p>
    <div className="recovery-code-actions">
      <button type="button" className="secondary" onClick={() => void copy()}>{copied ? <Check size={17} aria-hidden="true"/> : <Copy size={17} aria-hidden="true"/>}{copied ? 'Скопировано' : 'Скопировать всё'}</button>
      <button type="button" className="secondary" onClick={download}><Download size={17} aria-hidden="true"/>Скачать файл</button>
    </div>
    <p className="recovery-code-warning">Не передавайте код другим людям. После создания нового кода прежний перестаёт работать.</p>
    {error && <ErrorState message={error}/>}
    <span className="sr-only" role="status">{copied ? 'Логин и код восстановления скопированы' : ''}</span>
  </div>;
}
