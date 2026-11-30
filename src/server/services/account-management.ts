import { randomUUID } from 'node:crypto';
import type { Client, Transaction } from '@libsql/client';
import { z } from 'zod';
import { createRecoveryCode, verifyRecoveryCode } from '../auth/recovery';
import { hashPassword, verifyPassword } from '../auth/password';
import { tokenHash } from '../auth/session';
import { getClient } from '../db';
import { ApiError } from '../errors';
import { parse, recoverPasswordSchema } from '../validation';

export type AdminAccountRow = { id: string; login: string; role: 'admin' | 'student'; groupId: string; groupName: string; createdAt: number };
export type AdminUsersReport = { users: AdminAccountRow[]; groups: { id: string; name: string; count: number }[]; total: number; students: number; admins: number };
const currentPassword = z.string().min(1, 'Введите текущий пароль.').max(128);
const issueSchema = z.object({ currentPassword, identityVerified: z.literal(true, { error: 'Сначала подтвердите, что проверили личность пользователя.' }) }).strict();
const deleteSchema = z.object({ currentPassword, confirmLogin: z.string().min(1, 'Введите свой логин для подтверждения.').max(80) }).strict();
const RECOVERY_AGE_MS = 30 * 60_000;
type Account = { id: string; login: string; role: string; passwordHash: string };
function unauthorized() { return new ApiError('Сессия закончилась. Войдите в профиль.', 401, 'UNAUTHORIZED'); }
function credentialsChanged() { return new ApiError('Данные аккаунта уже изменились. Войдите снова и повторите действие.', 409, 'CREDENTIALS_CHANGED'); }
function invalidRecovery() { return new ApiError('Неверный логин или код восстановления.', 401, 'INVALID_RECOVERY_CODE'); }

export class AccountManagementService {
  constructor(private client: Client = getClient()) {}

  private async account(id: string, executor: Client | Transaction = this.client): Promise<Account> {
    const row = (await executor.execute({ sql: 'SELECT id,login,role,password_hash FROM users WHERE id=?', args: [id] })).rows[0];
    if (!row) throw unauthorized();
    return { id: String(row.id), login: String(row.login), role: String(row.role), passwordHash: String(row.password_hash) };
  }

  private async activeSession(tx: Transaction, userId: string, token: string | undefined, now: number) {
    if (!token) return;
    const row = (await tx.execute({ sql: 'SELECT id FROM sessions WHERE user_id=? AND token_hash=? AND expires_at>?', args: [userId, tokenHash(token), now] })).rows[0];
    if (!row) throw unauthorized();
  }

  private async assertUnchanged(tx: Transaction, verified: Account) {
    const latest = await this.account(verified.id, tx);
    if (latest.passwordHash !== verified.passwordHash || latest.login !== verified.login || latest.role !== verified.role) throw credentialsChanged();
    return latest;
  }

  async report(actorId: string): Promise<AdminUsersReport> {
    if ((await this.account(actorId)).role !== 'admin') throw new ApiError('Этот раздел доступен только администратору.', 403, 'FORBIDDEN');
    const results = await this.client.batch([
      'SELECT u.id,u.login,u.role,u.group_id,g.name AS group_name,u.created_at FROM users u JOIN groups g ON g.id=u.group_id ORDER BY u.created_at DESC,u.login',
      'SELECT g.id,g.name,COUNT(u.id) AS count FROM groups g LEFT JOIN users u ON u.group_id=g.id GROUP BY g.id,g.name ORDER BY g.name',
    ], 'read');
    const users: AdminAccountRow[] = results[0].rows.map(row => ({ id: String(row.id), login: String(row.login), role: row.role === 'admin' ? 'admin' : 'student', groupId: String(row.group_id), groupName: String(row.group_name), createdAt: Number(row.created_at) }));
    const admins = users.filter(user => user.role === 'admin').length;
    return { users, groups: results[1].rows.map(row => ({ id: String(row.id), name: String(row.name), count: Number(row.count) })), total: users.length, admins, students: users.length - admins };
  }

  async issueRecovery(actorId: string, targetId: string, input: unknown, currentToken?: string, now = Date.now()) {
    const data = parse(issueSchema, input), actor = await this.account(actorId);
    if (actor.role !== 'admin') throw new ApiError('Этот раздел доступен только администратору.', 403, 'FORBIDDEN');
    if (!await verifyPassword(data.currentPassword, actor.passwordHash)) throw new ApiError('Неверный текущий пароль администратора.', 401, 'INVALID_CURRENT_PASSWORD');
    if (actorId === targetId) throw new ApiError('Для своего аккаунта используйте личный код восстановления.', 400, 'RECOVERY_SELF');
    const target = await this.account(targetId);
    if (target.role !== 'student') throw new ApiError('Администратор не может восстанавливать доступ другому администратору.', 403, 'ADMIN_TARGET_PROTECTED');
    const recovery = createRecoveryCode(), expiresAt = now + RECOVERY_AGE_MS;
    const tx = await this.client.transaction('write');
    try {
      await this.activeSession(tx, actor.id, currentToken, now);
      await this.assertUnchanged(tx, actor);
      const latestTarget = await this.assertUnchanged(tx, target);
      if (latestTarget.role !== 'student') throw credentialsChanged();
      await tx.execute({ sql: 'INSERT INTO admin_account_recovery(user_id,code_hash,expires_at,created_at,created_by) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,created_at=excluded.created_at,created_by=excluded.created_by', args: [targetId, recovery.codeHash, expiresAt, now, actorId] });
      await tx.execute({ sql: 'DELETE FROM sessions WHERE user_id=?', args: [targetId] });
      // Revoking access also detaches this account from every browser's push
      // endpoint, including delivery leases linked with ON DELETE CASCADE.
      const hasPush = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='push_subscriptions'")).rows.length;
      if (hasPush) await tx.execute({ sql: 'DELETE FROM push_subscriptions WHERE user_id=?', args: [targetId] });
      await tx.execute({ sql: 'INSERT INTO account_management_audit VALUES(?,?,?,?,?)', args: [randomUUID(), 'recovery_issued', actorId, targetId, now] });
      await tx.commit();
      return { login: target.login, recoveryCode: recovery.recoveryCode, expiresAt };
    } finally { tx.close(); }
  }

  async recoverPassword(input: unknown, now = Date.now()): Promise<{ recoveryCode: string }> {
    const data = parse(recoverPasswordSchema, input);
    const found = (await this.client.execute({ sql: 'SELECT u.id,u.login,u.password_hash,u.role,r.code_hash,r.expires_at,p.code_hash AS personal_code_hash FROM users u LEFT JOIN admin_account_recovery r ON r.user_id=u.id LEFT JOIN account_recovery p ON p.user_id=u.id WHERE u.login=?', args: [data.login] })).rows[0];
    // Both comparisons run for unknown logins and invalid codes as well.
    const assisted = verifyRecoveryCode(data.recoveryCode, found?.code_hash ? String(found.code_hash) : undefined);
    const personal = verifyRecoveryCode(data.recoveryCode, found?.personal_code_hash ? String(found.personal_code_hash) : undefined);
    if (!found || (!assisted && !personal)) throw invalidRecovery();
    if (assisted && (found.role !== 'student' || Number(found.expires_at) <= now)) throw invalidRecovery();
    const passwordHash = await hashPassword(data.password), recovery = createRecoveryCode();
    const tx = await this.client.transaction('write');
    try {
      const latest = (await tx.execute({ sql: 'SELECT u.password_hash,u.role,r.code_hash,r.expires_at,p.code_hash AS personal_code_hash FROM users u LEFT JOIN admin_account_recovery r ON r.user_id=u.id LEFT JOIN account_recovery p ON p.user_id=u.id WHERE u.id=? AND u.login=?', args: [String(found.id), data.login] })).rows[0];
      if (!latest || latest.password_hash !== found.password_hash) throw invalidRecovery();
      if (assisted ? latest.role !== 'student' || latest.code_hash !== found.code_hash || Number(latest.expires_at) <= now : latest.personal_code_hash !== found.personal_code_hash) throw invalidRecovery();
      await tx.execute({ sql: 'UPDATE users SET password_hash=?,updated_at=? WHERE id=?', args: [passwordHash, now, String(found.id)] });
      await tx.execute({ sql: 'INSERT INTO account_recovery(user_id,code_hash,created_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash,created_at=excluded.created_at', args: [String(found.id), recovery.codeHash, now] });
      await tx.execute({ sql: 'DELETE FROM admin_account_recovery WHERE user_id=?', args: [String(found.id)] });
      await tx.execute({ sql: 'DELETE FROM sessions WHERE user_id=?', args: [String(found.id)] });
      const hasPush = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='push_subscriptions'")).rows.length;
      if (hasPush) await tx.execute({ sql: 'DELETE FROM push_subscriptions WHERE user_id=?', args: [String(found.id)] });
      if (assisted) await tx.execute({ sql: 'INSERT INTO account_management_audit VALUES(?,?,?,?,?)', args: [randomUUID(), 'recovery_redeemed', null, String(found.id), now] });
      await tx.commit();
      return { recoveryCode: recovery.recoveryCode };
    } finally { tx.close(); }
  }

  async deleteSelf(userId: string, input: unknown, currentToken?: string, now = Date.now()): Promise<{ ok: true }> {
    const data = parse(deleteSchema, input), account = await this.account(userId);
    if (account.role === 'admin') throw new ApiError('Удаление аккаунта администратора через приложение отключено: сначала нужно передать управление.', 403, 'ADMIN_DELETION_PROTECTED');
    if (data.confirmLogin !== account.login) throw new ApiError('Введите свой логин точно, включая регистр.', 400, 'LOGIN_CONFIRMATION');
    if (!await verifyPassword(data.currentPassword, account.passwordHash)) throw new ApiError('Неверный текущий пароль.', 401, 'INVALID_CURRENT_PASSWORD');
    const tx = await this.client.transaction('write');
    try {
      await this.activeSession(tx, userId, currentToken, now);
      await this.assertUnchanged(tx, account);
      // Keep shared timetables and attribution, deleting only this account’s private data.
      const tables = new Set((await tx.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(row => String(row.name)));
      const attribution = (await tx.execute({ sql: 'SELECT 1 FROM schedule_manual_weeks WHERE updated_by=? LIMIT 1', args: [userId] })).rows.length;
      if (attribution) throw new ApiError('У этого аккаунта есть история управления расписанием. Обратитесь к администратору для удаления с сохранением авторства.', 409, 'ACCOUNT_ATTRIBUTION');
      const privateTables = ['sessions', 'account_recovery', 'admin_account_recovery', 'attendance', 'cat_feedings', 'design_ballots', 'lesson_notes', 'notification_preferences', 'change_reads', 'push_subscriptions', 'push_deliveries', 'notification_deliveries', 'in_app_notifications', 'notification_events'].filter(table => tables.has(table));
      // Batch the metadata reads and writes so a remote database does not need
      // one network round trip for every private record type in this transaction.
      const columns = await tx.batch(privateTables.map(table => `PRAGMA table_info("${table}")`));
      const deletions = privateTables.filter((_, index) => columns[index].rows.some(column => column.name === 'user_id'));
      await tx.batch([
        ...deletions.map(table => ({ sql: `DELETE FROM "${table}" WHERE user_id=?`, args: [userId] })),
        { sql: 'UPDATE import_drafts SET created_by=NULL WHERE created_by=?', args: [userId] },
        { sql: 'INSERT INTO account_management_audit VALUES(?,?,?,?,?)', args: [randomUUID(), 'account_deleted', null, userId, now] },
        { sql: 'DELETE FROM users WHERE id=?', args: [userId] },
      ]);
      await tx.commit();
      return { ok: true };
    } finally { tx.close(); }
  }
}
