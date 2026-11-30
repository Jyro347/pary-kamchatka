import { randomUUID } from 'node:crypto';
import type { Client } from '@libsql/client';
import { z } from 'zod';
import { getClient } from '../db';
import { ApiError } from '../errors';
import { verifyPassword } from '../auth/password';
import { tokenHash } from '../auth/session';
import { parse } from '../validation';
import { createDatabaseBackup, parseBackupKey } from './database-backup';

const schema = z.object({ currentPassword: z.string().min(1, 'Введите текущий пароль.').max(128) }).strict();
export class AdminBackupService {
  constructor(private client: Client = getClient()) {}
  private async actor(userId: string, token?: string) {
    const row = (await this.client.execute({ sql: 'SELECT id,role,password_hash FROM users WHERE id=?', args: [userId] })).rows[0];
    if (!row || row.role !== 'admin') throw new ApiError('Этот раздел доступен только администратору.', 403, 'FORBIDDEN');
    if (token && !(await this.client.execute({ sql: 'SELECT 1 FROM sessions WHERE user_id=? AND token_hash=? AND expires_at>?', args: [userId, tokenHash(token), Date.now()] })).rows.length) throw new ApiError('Войдите снова.', 401, 'UNAUTHORIZED');
    return row;
  }
  async status(userId: string) {
    await this.actor(userId);
    const latest = (await this.client.execute('SELECT created_at,bytes,fingerprint FROM backup_history ORDER BY created_at DESC LIMIT 1')).rows[0];
    return { available: !!process.env.PARY_BACKUP_KEY, lastBackup: latest ? { createdAt: Number(latest.created_at), bytes: Number(latest.bytes), fingerprint: String(latest.fingerprint) } : null, restorationVerifiedAt: process.env.PARY_LAST_RESTORE_VERIFIED_AT || null, initialBackupAt: process.env.PARY_INITIAL_BACKUP_AT || null };
  }
  async download(userId: string, input: unknown, token?: string) {
    const data = parse(schema, input), actor = await this.actor(userId, token);
    if (!await verifyPassword(data.currentPassword, String(actor.password_hash))) throw new ApiError('Неверный текущий пароль.', 401, 'INVALID_CURRENT_PASSWORD');
    if (!process.env.PARY_BACKUP_KEY) throw new ApiError('Ключ резервного копирования ещё не настроен.', 503, 'BACKUP_UNAVAILABLE');
    const key = parseBackupKey(process.env.PARY_BACKUP_KEY);
    try {
      const backup = await createDatabaseBackup(this.client, key);
      const current = await this.actor(userId, token);
      if (current.password_hash !== actor.password_hash) throw new ApiError('Данные аккаунта изменились. Войдите снова.', 409, 'CREDENTIALS_CHANGED');
      await this.client.execute({ sql: 'INSERT INTO backup_history VALUES (?,?,?,?,?,?)', args: [randomUUID(), userId, Date.now(), backup.report.bytes, backup.report.fingerprint, JSON.stringify(backup.report.tables)] });
      return backup;
    } finally { key.fill(0); }
  }
}
