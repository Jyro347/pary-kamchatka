import { and, eq, gt, sql } from 'drizzle-orm';
import type { Preferences, Profile } from '../../domain/types';
import { newSession, profileFromUser, tokenHash } from '../auth/session';
import { hashPassword, verifyPassword } from '../auth/password';
import { createRecoveryCode } from '../auth/recovery';
import { getDb } from '../db';
import { accountRecovery, notificationPreferences, sessions, users } from '../db/schema';
import { ApiError } from '../errors';
import { credentialsSchema, parse, recoveryIssueSchema } from '../validation';
import { DEFAULT_PREFERENCES } from './student';
import { AccountManagementService } from './account-management';

async function confirmedAccount(user: Profile, currentPassword: string) {
  const [account] = await getDb().select().from(users).where(eq(users.id, user.id)).limit(1);
  if (!account) throw new ApiError('Сессия закончилась. Войдите в профиль.', 401, 'UNAUTHORIZED');
  if (!await verifyPassword(currentPassword, account.passwordHash)) {
    throw new ApiError('Неверный текущий пароль.', 401, 'INVALID_CURRENT_PASSWORD');
  }
  return account;
}

function staleCredentials(): ApiError {
  return new ApiError('Данные аккаунта уже изменились. Войдите снова и повторите действие.', 409, 'CREDENTIALS_CHANGED');
}

export async function changeCredentials(
  user: Profile,
  input: unknown,
  currentToken?: string,
  now = Date.now(),
): Promise<{ user: Profile; preferences: Preferences; token: string }> {
  const data = parse(credentialsSchema, input);
  const account = await confirmedAccount(user, data.currentPassword);
  const login = data.login ?? account.login;
  const loginChanged = login !== account.login;
  if (account.loginChangeRequired && !loginChanged) {
    throw new ApiError('Введите новый логин, чтобы продолжить.', 403, 'LOGIN_CHANGE_REQUIRED');
  }
  if (!loginChanged && data.password === undefined) {
    throw new ApiError('Логин уже такой. Укажите новый логин или пароль.', 400, 'NO_CHANGES');
  }
  const passwordHash = data.password === undefined ? account.passwordHash : await hashPassword(data.password);
  const session = newSession(account.id, now);
  const changed = await getDb().transaction(async tx => {
    if (currentToken) {
      const [active] = await tx.select({ id: sessions.id }).from(sessions).where(and(
        eq(sessions.userId, account.id), eq(sessions.tokenHash, tokenHash(currentToken)), gt(sessions.expiresAt, now),
      )).limit(1);
      if (!active) throw new ApiError('Сессия закончилась. Войдите в профиль.', 401, 'UNAUTHORIZED');
    }
    const [latest] = await tx.select().from(users).where(eq(users.id, account.id)).limit(1);
    if (!latest || latest.login !== account.login || latest.passwordHash !== account.passwordHash) throw staleCredentials();
    const [taken] = await tx.select({ id: users.id }).from(users).where(sql`upper(${users.login}) = ${login}`).limit(1);
    if (taken && taken.id !== account.id) throw new ApiError('Этот логин уже занят. Выберите другой.', 409, 'LOGIN_TAKEN');
    const [preferences] = await tx.select({
      beforeLesson: notificationPreferences.beforeLesson, lessonStart: notificationPreferences.lessonStart,
      scheduleChanges: notificationPreferences.scheduleChanges, cancellations: notificationPreferences.cancellations,
    }).from(notificationPreferences).where(eq(notificationPreferences.userId, account.id)).limit(1);
    // Compare verified credentials again in the write itself. A concurrent
    // password reset cannot be overwritten by a request verified earlier.
    const [updated] = await tx.update(users).set({ login, loginChangeRequired: false, passwordHash, updatedAt: now }).where(and(
      eq(users.id, account.id), eq(users.login, account.login), eq(users.passwordHash, account.passwordHash),
    )).returning();
    if (!updated) throw staleCredentials();
    await tx.delete(sessions).where(eq(sessions.userId, account.id));
    await tx.run(sql`DELETE FROM admin_account_recovery WHERE user_id=${account.id}`);
    await tx.insert(sessions).values(session.record);
    // Keep this device connected and revoke other devices atomically with the
    // credentials. A failed push write must not commit a password without
    // returning the new session cookie to its owner.
    if (currentToken) await tx.run(sql`UPDATE push_subscriptions SET session_hash=${session.record.tokenHash},updated_at=${now} WHERE user_id=${account.id} AND session_hash=${tokenHash(currentToken)}`);
    await tx.run(sql`DELETE FROM push_subscriptions WHERE user_id=${account.id} AND (session_hash IS NULL OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=push_subscriptions.user_id AND s.token_hash=push_subscriptions.session_hash AND s.expires_at>${now}))`);
    return { updated, preferences: preferences ?? { ...DEFAULT_PREFERENCES } };
  });
  return { user: profileFromUser(changed.updated), preferences: changed.preferences, token: session.token };
}

export async function issueRecoveryCode(
  user: Profile,
  input: unknown,
  currentToken?: string,
  now = Date.now(),
): Promise<{ recoveryCode: string }> {
  const data = parse(recoveryIssueSchema, input);
  const account = await confirmedAccount(user, data.currentPassword);
  const recovery = createRecoveryCode();
  await getDb().transaction(async tx => {
    if (currentToken) {
      const [active] = await tx.select({ id: sessions.id }).from(sessions).where(and(
        eq(sessions.userId, account.id), eq(sessions.tokenHash, tokenHash(currentToken)), gt(sessions.expiresAt, now),
      )).limit(1);
      if (!active) throw new ApiError('Сессия закончилась. Войдите в профиль.', 401, 'UNAUTHORIZED');
    }
    const [latest] = await tx.select().from(users).where(eq(users.id, account.id)).limit(1);
    if (!latest || latest.login !== account.login || latest.passwordHash !== account.passwordHash) throw staleCredentials();
    await tx.insert(accountRecovery).values({ userId: account.id, codeHash: recovery.codeHash, createdAt: now })
      .onConflictDoUpdate({ target: accountRecovery.userId, set: { codeHash: recovery.codeHash, createdAt: now } });
    await tx.run(sql`DELETE FROM admin_account_recovery WHERE user_id=${account.id}`);
  });
  return { recoveryCode: recovery.recoveryCode };
}

export async function recoverPassword(input: unknown, now = Date.now()): Promise<{ recoveryCode: string }> {
  return new AccountManagementService().recoverPassword(input, now);
}
