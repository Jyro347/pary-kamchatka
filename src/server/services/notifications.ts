import { createECDH, createHash, ECDH, randomUUID } from 'node:crypto';
import type { Client, Row } from '@libsql/client';
import webPush, { type PushSubscription, type RequestOptions } from 'web-push';
import { addDays, clock, dateKey, formatDate, weekStart } from '@/domain/dates';
import { getClient } from '../db';
import { ApiError } from '../errors';
import { tokenHash } from '../auth/session';
import { ScheduleFallbackService } from './schedule-fallback';
import {scheduleLink} from '@/domain/schedule-navigation';

export type NotificationKind = 'beforeLesson' | 'lessonStart' | 'scheduleChanges' | 'cancellations';
export type Notification = { userId: string; lessonId: string; kind: NotificationKind };
export type NotificationDelivery = { delivered: true } | { delivered: false; reason: 'not_implemented' | 'disabled' | 'not_subscribed' };
export interface NotificationService { readonly deliveryAvailable: boolean; deliver(notification: Notification): Promise<NotificationDelivery> }
export class DisabledNotificationService implements NotificationService {
  readonly deliveryAvailable = false;
  async deliver(notification: Notification): Promise<NotificationDelivery> { void notification; return { delivered: false, reason: 'not_implemented' }; }
}
export type PushMessage = { title: string; body: string; tag: string; url: string; kind: NotificationKind | 'test'; lessonId?: string };
export type PushStatus = { available: boolean; publicKey: string | null; subscriptions: number; endpoints: string[]; schedulerReady: boolean };
type Vapid = { subject: string; publicKey: string; privateKey: string };
export type PushSender = (subscription: PushSubscription, message: PushMessage, options: RequestOptions) => Promise<void>;
export type ReminderStarter = (jobId: string, startsAt: number) => Promise<string>;
type DeliveryResult = { sent: number; failed: number; expired: number; skipped: number };
type ServiceOptions = {
  client?: Client; env?: NodeJS.ProcessEnv; now?: () => number;
  sender?: PushSender; startReminder?: ReminderStarter;
  ensureWeek?: (groupId: string, week: string) => Promise<void>;
};
const LATE_LIMIT = 3 * 60_000, DELIVERY_LEASE = 60_000;
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
const emptyResult = (): DeliveryResult => ({ sent: 0, failed: 0, expired: 0, skipped: 0 });
const truth = (value: unknown): boolean => Number(value) === 1;
const subscriptionFromRow = (row: Row): PushSubscription => ({ endpoint: String(row.endpoint), keys: { p256dh: String(row.p256dh), auth: String(row.auth) } });

/** Push endpoints are server-side fetch targets, so generic user-provided URLs are forbidden. */
export function validatePushEndpoint(input: unknown): string {
  if (typeof input !== 'string' || input.length > 2048) throw new ApiError('Некорректная подписка уведомлений.');
  let url: URL;
  try { url = new URL(input); } catch { throw new ApiError('Некорректный адрес push-службы.'); }
  const official = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname) || /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname);
  if (!official || url.protocol !== 'https:' || url.port && url.port !== '443' || url.username || url.password || url.hash || url.pathname === '/') throw new ApiError('Эта push-служба не поддерживается. Используйте Chrome, Safari, Firefox или Edge.');
  return url.href;
}
function binaryKey(input: unknown, size: number): string {
  if (typeof input !== 'string' || !/^[A-Za-z0-9_-]+$/.test(input) || Buffer.from(input, 'base64url').length !== size) throw new ApiError('Повреждены ключи подписки уведомлений.');
  return input;
}
export function validatePushSubscription(input: unknown): PushSubscription {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError('Некорректная подписка уведомлений.');
  const payload = input as Record<string, unknown>, keys = payload.keys as Record<string, unknown> | undefined;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys) || payload.expirationTime !== undefined && payload.expirationTime !== null && (typeof payload.expirationTime !== 'number' || !Number.isFinite(payload.expirationTime) || payload.expirationTime < 0)) throw new ApiError('Некорректная подписка уведомлений.');
  const p256dh = binaryKey(keys.p256dh, 65), auth = binaryKey(keys.auth, 16);
  try { if (Buffer.from(p256dh, 'base64url')[0] !== 4) throw new Error(); ECDH.convertKey(p256dh, 'prime256v1', 'base64url', 'base64url', 'uncompressed'); } catch { throw new ApiError('Некорректный открытый ключ подписки.'); }
  return { endpoint: validatePushEndpoint(payload.endpoint), keys: { p256dh, auth }, expirationTime: payload.expirationTime as number | null | undefined };
}
function configuredVapid(env: NodeJS.ProcessEnv): Vapid | null {
  if (env.PARY_PUSH_ENABLED !== '1' || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return null;
  try {
    const subject = new URL(env.VAPID_SUBJECT);
    if (subject.protocol !== 'https:' || subject.username || subject.password || subject.hostname === 'localhost' || subject.hostname === '127.0.0.1') return null;
    const publicKey = binaryKey(env.VAPID_PUBLIC_KEY, 65), privateKey = binaryKey(env.VAPID_PRIVATE_KEY, 32), ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    if (ecdh.getPublicKey().toString('base64url') !== publicKey) return null;
    return { subject: subject.href, publicKey, privateKey };
  } catch { return null; }
}
const defaultSender: PushSender = async (subscription, message, options) => { await webPush.sendNotification(subscription, JSON.stringify(message), options); };
async function defaultStarter(jobId: string, startsAt: number): Promise<string> {
  const [{ start }, { lessonReminderWorkflow }] = await Promise.all([import('workflow/api'), import('../../workflows/lesson-reminder')]);
  return (await start(lessonReminderWorkflow, [jobId, startsAt])).runId;
}

export class WebPushNotificationService implements NotificationService {
  constructor(private readonly options: ServiceOptions = {}) {}
  private connection(): Client { return this.options.client ?? getClient(); }
  private now(): number { return (this.options.now ?? Date.now)(); }
  private env(): NodeJS.ProcessEnv { return this.options.env ?? process.env; }
  get deliveryAvailable(): boolean { return configuredVapid(this.env()) !== null; }
  get schedulerReady(): boolean { return this.deliveryAvailable && this.env().PARY_REMINDERS_ENABLED === '1'; }
  async status(userId: string): Promise<PushStatus> {
    const rows = (await this.connection().execute({ sql: 'SELECT endpoint FROM push_subscriptions WHERE user_id=? ORDER BY created_at DESC LIMIT 6', args: [userId] })).rows;
    const endpoints = rows.map(row => String(row.endpoint));
    return { available: this.deliveryAvailable, publicKey: configuredVapid(this.env())?.publicKey ?? null, subscriptions: endpoints.length, endpoints, schedulerReady: this.schedulerReady };
  }
  async saveSubscription(userId: string, input: unknown, token?: string): Promise<PushStatus> {
    if (!this.deliveryAvailable) throw new ApiError('Уведомления ещё не настроены. Попробуйте позже.', 503, 'PUSH_UNAVAILABLE');
    const subscription = validatePushSubscription(input), client = this.connection(), now = this.now(), sessionHash = token ? tokenHash(token) : null;
    if (subscription.expirationTime != null && subscription.expirationTime <= now) throw new ApiError('Подписка истекла. Включите уведомления заново.');
    const tx = await client.transaction('write');
    try {
      if (!(await tx.execute({ sql: 'SELECT id FROM users WHERE id=?', args: [userId] })).rows.length) throw new ApiError('Профиль не найден.', 401, 'UNAUTHORIZED');
      if (sessionHash && !(await tx.execute({ sql: 'SELECT id FROM sessions WHERE user_id=? AND token_hash=? AND expires_at>?', args: [userId, sessionHash, now] })).rows.length) throw new ApiError('Сессия закончилась. Войдите снова.', 401, 'UNAUTHORIZED');
      const existing = (await tx.execute({ sql: 'SELECT id,user_id FROM push_subscriptions WHERE endpoint=?', args: [subscription.endpoint] })).rows[0];
      if (existing && existing.user_id !== userId) throw new ApiError('Этот браузер привязан к другому аккаунту. Выйдите из него и включите уведомления снова.', 409, 'PUSH_ALREADY_BOUND');
      if (!existing && Number((await tx.execute({ sql: 'SELECT count(*) count FROM push_subscriptions WHERE user_id=?', args: [userId] })).rows[0].count) >= 6) throw new ApiError('Уведомления уже подключены на 6 устройствах. Отключите одно из них.', 409, 'PUSH_DEVICE_LIMIT');
      await tx.execute({ sql: 'INSERT INTO push_subscriptions (id,user_id,session_hash,endpoint,p256dh,auth,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET session_hash=excluded.session_hash,p256dh=excluded.p256dh,auth=excluded.auth,updated_at=excluded.updated_at', args: [randomUUID(), userId, sessionHash, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth, now, now] });
      await tx.commit();
    } catch (error) { if (!tx.closed) await tx.rollback(); throw error; } finally { tx.close(); }
    return this.status(userId);
  }
  async removeSubscription(userId: string, input: unknown): Promise<PushStatus> {
    const endpoint = validatePushEndpoint((input as { endpoint?: unknown } | null)?.endpoint);
    await this.connection().execute({ sql: 'DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?', args: [userId, endpoint] });
    return this.status(userId);
  }
  async revokeSession(userId: string, token: string | undefined): Promise<void> {
    if (token) await this.connection().execute({ sql: 'DELETE FROM push_subscriptions WHERE user_id=? AND session_hash=?', args: [userId, tokenHash(token)] });
  }
  async rotateSession(userId: string, oldToken: string | undefined, newToken: string): Promise<void> {
    const client = this.connection(), now = this.now(), statements = [];
    if (oldToken) statements.push({ sql: 'UPDATE push_subscriptions SET session_hash=?,updated_at=? WHERE user_id=? AND session_hash=? AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=? AND s.token_hash=? AND s.expires_at>?)', args: [tokenHash(newToken), now, userId, tokenHash(oldToken), userId, tokenHash(newToken), now] });
    // Credential changes revoke other sessions. Remove their endpoints as well,
    // without discarding a browser which has already signed in again meanwhile.
    statements.push({ sql: 'DELETE FROM push_subscriptions WHERE user_id=? AND (session_hash IS NULL OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=push_subscriptions.user_id AND s.token_hash=push_subscriptions.session_hash AND s.expires_at>?))', args: [userId, now] });
    await client.batch(statements, 'write');
  }
  async revokeUser(userId: string): Promise<void> { await this.connection().execute({ sql: 'DELETE FROM push_subscriptions WHERE user_id=?', args: [userId] }); }

  private async send(row: Row, eventKey: string, message: PushMessage, ttl = 180): Promise<keyof DeliveryResult> {
    const vapid = configuredVapid(this.env());
    if (!vapid) return 'skipped';
    const client = this.connection(), now = this.now();
    const claimed = await client.execute({ sql: "INSERT INTO push_deliveries (subscription_id,event_key,status,lease_until,sent_at) VALUES (?,?,'sending',?,NULL) ON CONFLICT(subscription_id,event_key) DO UPDATE SET status='sending',lease_until=excluded.lease_until WHERE push_deliveries.status!='sent' AND push_deliveries.lease_until<=? RETURNING subscription_id", args: [row.id!, eventKey, now + DELIVERY_LEASE, now] });
    if (!claimed.rows.length) return 'skipped';
    try {
      validatePushSubscription(subscriptionFromRow(row));
      const active = await client.execute({ sql: 'SELECT p.id FROM push_subscriptions p JOIN users u ON u.id=p.user_id WHERE p.id=? AND (p.session_hash IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=p.user_id AND s.token_hash=p.session_hash AND s.expires_at>?))', args: [row.id!, this.now()] });
      let relevant = active.rows.length > 0;
      if (relevant && message.lessonId && (message.kind === 'beforeLesson' || message.kind === 'lessonStart')) {
        const field = message.kind === 'beforeLesson' ? 'before_lesson' : 'lesson_start', jobId = eventKey.split(':')[1];
        const offset = message.kind === 'beforeLesson' ? 5 * 60_000 : 0, sendAt = this.now();
        relevant = (await client.execute({ sql: `SELECT 1 FROM users u JOIN notification_preferences n ON n.user_id=u.id JOIN lessons l ON l.group_id=u.group_id JOIN notification_jobs j ON j.lesson_id=l.id AND j.starts_at=l.starts_at JOIN schedule_weeks w ON w.group_id=l.group_id AND w.week_start=l.week_start WHERE u.id=? AND l.id=? AND j.id=? AND n.${field}=1 AND w.published=1 AND l.status='scheduled' AND l.starts_at-? BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id)`, args: [row.user_id!, message.lessonId, jobId, offset, sendAt - LATE_LIMIT, sendAt + 1000] })).rows.length > 0;
      }
      if (relevant && row.notification_group_id) relevant = (await client.execute({ sql: 'SELECT 1 FROM users u JOIN notification_preferences n ON n.user_id=u.id WHERE u.id=? AND u.group_id=? AND ((n.schedule_changes=1 AND ? > 0) OR (n.cancellations=1 AND ? > 0))', args: [row.user_id!, row.notification_group_id, row.notification_changes ?? 0, row.notification_cancellations ?? 0] })).rows.length > 0;
      if (!relevant) { await client.execute({ sql: 'DELETE FROM push_deliveries WHERE subscription_id=? AND event_key=?', args: [row.id!, eventKey] }); return 'skipped'; }
      await (this.options.sender ?? defaultSender)(subscriptionFromRow(row), message, { vapidDetails: vapid, timeout: 8000, TTL: ttl, urgency: 'normal', topic: digest(eventKey).slice(0, 32) });
      await client.execute({ sql: "UPDATE push_deliveries SET status='sent',lease_until=0,sent_at=? WHERE subscription_id=? AND event_key=?", args: [this.now(), row.id!, eventKey] });
      return 'sent';
    } catch (error) {
      const status = Number((error as { statusCode?: unknown } | null)?.statusCode);
      if (status === 404 || status === 410) { await client.execute({ sql: 'DELETE FROM push_subscriptions WHERE id=?', args: [row.id!] }); return 'expired'; }
      await client.execute({ sql: "UPDATE push_deliveries SET status='pending',lease_until=0 WHERE subscription_id=? AND event_key=?", args: [row.id!, eventKey] });
      return 'failed';
    }
  }
  private async recipients(rows: Row[], eventKey: string, message: PushMessage | ((row: Row) => PushMessage), ttl?: number): Promise<DeliveryResult> {
    const result = emptyResult();
    for (let index = 0; index < rows.length; index += 3) for (const status of await Promise.all(rows.slice(index, index + 3).map(row => this.send(row, eventKey, typeof message === 'function' ? message(row) : message, ttl)))) result[status]++;
    return result;
  }
  async test(userId: string, input: unknown): Promise<{ delivered: boolean }> {
    if (!this.deliveryAvailable) throw new ApiError('Уведомления ещё не настроены.', 503, 'PUSH_UNAVAILABLE');
    const endpoint = validatePushEndpoint((input as { endpoint?: unknown } | null)?.endpoint), row = (await this.connection().execute({ sql: 'SELECT * FROM push_subscriptions WHERE user_id=? AND endpoint=?', args: [userId, endpoint] })).rows[0];
    if (!row) throw new ApiError('Сначала включите уведомления на этом устройстве.', 404, 'PUSH_NOT_FOUND');
    const status = await this.send(row, `test:${Math.floor(this.now() / 60_000)}`, { title: 'Уведомления «Пар» работают', body: 'Теперь важное расписание будет под рукой. Выберите нужные напоминания в профиле.', tag: 'pary-push-test', kind: 'test', url: '/' });
    if (status === 'failed') throw new ApiError('Push-служба временно недоступна. Попробуйте позже.', 503, 'PUSH_DELIVERY_FAILED');
    if (status === 'expired') throw new ApiError('Подписка истекла. Включите уведомления снова.', 409, 'PUSH_EXPIRED');
    return { delivered: status === 'sent' };
  }

  async plan(groupId: string): Promise<{ planned: number }> {
    if (!this.schedulerReady) return { planned: 0 };
    const client = this.connection(), now = this.now();
    const opted = await client.execute({ sql: 'SELECT 1 FROM users u JOIN notification_preferences n ON n.user_id=u.id JOIN push_subscriptions p ON p.user_id=u.id WHERE u.group_id=? AND (n.before_lesson=1 OR n.lesson_start=1) AND (p.session_hash IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=p.user_id AND s.token_hash=p.session_hash AND s.expires_at>?)) LIMIT 1', args: [groupId, now] });
    if (!opted.rows.length) return { planned: 0 };
    const current = weekStart(dateKey(now)), weeks = [current, addDays(current, 7), addDays(current, 14)];
    const ensure = this.options.ensureWeek ?? ((group: string, week: string) => new ScheduleFallbackService(client).ensure(group, week));
    for (const week of weeks) await ensure(groupId, week);
    // Exclude existing jobs in the read itself: a routine schedule refresh must
    // not make one remote INSERT attempt for every lesson already scheduled.
    const rows = (await client.execute({ sql: "SELECT l.id,l.starts_at FROM lessons l JOIN schedule_weeks w ON w.group_id=l.group_id AND w.week_start=l.week_start LEFT JOIN notification_jobs j ON j.lesson_id=l.id AND j.starts_at=l.starts_at WHERE l.group_id=? AND w.published=1 AND l.status='scheduled' AND l.starts_at>? AND l.week_start<=? AND (j.id IS NULL OR j.status='failed' OR (j.status='starting' AND j.lease_until<=?)) AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id) ORDER BY l.starts_at LIMIT 180", args: [groupId, now, weeks[2], now] })).rows;
    let planned = 0, failed = 0;
    for (let offset = 0; offset < rows.length; offset += 4) {
      // Claim just the next four jobs. Claiming the whole horizon at once could
      // let a later job's lease expire while earlier starts are still running.
      const claimedAt = this.now(), leaseUntil = claimedAt + DELIVERY_LEASE;
      const jobs = rows.slice(offset, offset + 4).map(row => ({ lessonId: row.id!, startsAt: Number(row.starts_at), id: digest(`${row.id}:${row.starts_at}`) }));
      const claims = await client.batch(jobs.map(job => ({ sql: "INSERT INTO notification_jobs (id,lesson_id,starts_at,workflow_id,status,lease_until,created_at) VALUES (?,?,?,NULL,'starting',?,?) ON CONFLICT(lesson_id,starts_at) DO UPDATE SET status='starting',lease_until=excluded.lease_until WHERE notification_jobs.status='failed' OR (notification_jobs.status='starting' AND notification_jobs.lease_until<=?) RETURNING id", args: [job.id, job.lessonId, job.startsAt, leaseUntil, now, claimedAt] })), 'write');
      const owned = jobs.filter((_, index) => claims[index].rows.length > 0);
      const starts = await Promise.all(owned.map(async job => {
        try { return { ...job, workflowId: await (this.options.startReminder ?? defaultStarter)(job.id, job.startsAt) }; }
        catch { failed++; return { ...job, workflowId: null }; }
      }));
      if (starts.length) {
        const recorded = await client.batch(starts.map(job => ({ sql: "UPDATE notification_jobs SET workflow_id=?,status=?,lease_until=0 WHERE id=? AND status='starting' AND lease_until=? RETURNING id", args: [job.workflowId, job.workflowId ? 'scheduled' : 'failed', job.id, leaseUntil] })), 'write');
        planned += starts.filter((job, index) => job.workflowId && recorded[index].rows.length).length;
      }
    }
    // A durable continuation step retries only failed starts. Successful jobs
    // are filtered above, and post-response API tasks already isolate errors.
    if (failed) throw new ApiError('Не удалось запланировать часть напоминаний. Планирование будет повторено.', 503, 'PUSH_SCHEDULE_RETRY');
    return { planned };
  }
  async deliverReminder(jobId: string, kind: 'beforeLesson' | 'lessonStart', onlyUserId?: string): Promise<DeliveryResult> {
    if (!this.schedulerReady) return emptyResult();
    const client = this.connection(), now = this.now();
    const lesson = (await client.execute({ sql: "SELECT l.*,j.starts_at AS planned_start,w.published FROM notification_jobs j JOIN lessons l ON l.id=j.lesson_id JOIN schedule_weeks w ON w.group_id=l.group_id AND w.week_start=l.week_start WHERE j.id=? AND l.status='scheduled' AND w.published=1 AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id)", args: [jobId] })).rows[0];
    if (!lesson || Number(lesson.starts_at) !== Number(lesson.planned_start)) return emptyResult();
    const due = Number(lesson.starts_at) - (kind === 'beforeLesson' ? 5 * 60_000 : 0);
    if (now < due - 1000 || now - due > LATE_LIMIT) return emptyResult();
    const field = kind === 'beforeLesson' ? 'before_lesson' : 'lesson_start';
    const rows = (await client.execute({ sql: `SELECT p.* FROM push_subscriptions p JOIN users u ON u.id=p.user_id JOIN notification_preferences n ON n.user_id=u.id WHERE u.group_id=? AND n.${field}=1 ${onlyUserId ? 'AND u.id=?' : ''} AND (p.session_hash IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=p.user_id AND s.token_hash=p.session_hash AND s.expires_at>?))`, args: [lesson.group_id!, ...(onlyUserId ? [onlyUserId] : []), now] })).rows;
    const room = lesson.room ? ` · ауд. ${lesson.room}` : '';
    const result = await this.recipients(rows, `reminder:${jobId}:${kind}`, { title: kind === 'beforeLesson' ? 'До пары 5 минут' : 'Пара начинается', body: `${clock(Number(lesson.starts_at))} · ${lesson.subject}${room}`, tag: `pary-${jobId}-${kind}`, kind, lessonId: String(lesson.id), url: scheduleLink({date:dateKey(Number(lesson.starts_at)),lessonId:String(lesson.id),groupId:String(lesson.group_id)}) }, Math.max(1, Math.ceil((due + LATE_LIMIT - now) / 1000)));
    if (result.failed) throw new ApiError('Push-служба временно недоступна.', 503, 'PUSH_RETRY');
    return result;
  }
  async continueReminders(jobId: string): Promise<{ planned: number }> {
    const row = (await this.connection().execute({ sql: 'SELECT l.group_id FROM notification_jobs j JOIN lessons l ON l.id=j.lesson_id WHERE j.id=?', args: [jobId] })).rows[0];
    await this.connection().execute({ sql: "UPDATE notification_jobs SET status='completed',lease_until=0 WHERE id=?", args: [jobId] });
    return row ? this.plan(String(row.group_id)) : { planned: 0 };
  }
  async notifyChanges(groupId: string, week: string, sinceMs: number): Promise<DeliveryResult> {
    if (!this.deliveryAvailable || !Number.isFinite(sinceMs)) return emptyResult();
    const client = this.connection(), now = this.now();
    const rows = (await client.execute({ sql: 'SELECT c.id,c.lesson_id,c.kind,c.before_json,c.after_json,l.starts_at,g.name,w.version FROM schedule_changes c JOIN lessons l ON l.id=c.lesson_id JOIN groups g ON g.id=c.group_id JOIN schedule_weeks w ON w.group_id=l.group_id AND w.week_start=l.week_start WHERE c.group_id=? AND l.week_start=? AND c.published_at>=? AND c.published_at<=? AND w.published=1 AND NOT EXISTS (SELECT 1 FROM change_archives a WHERE a.change_id=c.id) AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id) ORDER BY l.starts_at,c.id', args: [groupId, week, Math.max(sinceMs, now - 24 * 60 * 60_000), now] })).rows;
    if (!rows.length || rows.every(row => row.before_json == null) && Number(rows[0].version) <= 1) return emptyResult();
    const cancellations = rows.filter(row => row.kind === 'cancelled' || (() => { try { return JSON.parse(String(row.after_json)).status === 'cancelled'; } catch { return false; } })()).length;
    const changes = rows.length - cancellations;
    const subscribers = (await client.execute({ sql: 'SELECT p.*,u.group_id AS notification_group_id,n.schedule_changes,n.cancellations,? AS notification_changes,? AS notification_cancellations FROM push_subscriptions p JOIN users u ON u.id=p.user_id JOIN notification_preferences n ON n.user_id=u.id WHERE u.group_id=? AND ((n.schedule_changes=1 AND ? > 0) OR (n.cancellations=1 AND ? > 0)) AND (p.session_hash IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=p.user_id AND s.token_hash=p.session_hash AND s.expires_at>?))', args: [changes, cancellations, groupId, changes, cancellations, now] })).rows;
    const eventKey = `changes:${digest(rows.map(row => String(row.id)).sort().join(':'))}`;
    const result = await this.recipients(subscribers, eventKey, row => {
      const bits = [truth(row.schedule_changes) && changes ? `изменений: ${changes}` : '', truth(row.cancellations) && cancellations ? `отмен: ${cancellations}` : ''].filter(Boolean).join(', ');
      const target=rows.find(change=>{
        let cancelled=change.kind==='cancelled';try{cancelled ||= JSON.parse(String(change.after_json)).status==='cancelled';}catch{}
        return cancelled?truth(row.cancellations):truth(row.schedule_changes);
      })??rows[0];
      return { title: 'Расписание обновилось', body: `${rows[0].name} · неделя с ${formatDate(week)} · ${bits}. Откройте расписание, чтобы увидеть детали.`, tag: `pary-${eventKey}`, kind: truth(row.schedule_changes) && changes ? 'scheduleChanges' : 'cancellations', lessonId:String(target.lesson_id),url: scheduleLink({date:dateKey(Number(target.starts_at)),lessonId:String(target.lesson_id),groupId}) };
    }, 3600);
    if (result.failed) throw new ApiError('Push-служба временно недоступна.', 503, 'PUSH_RETRY');
    return result;
  }
  async notifyWithdrawal(groupId: string, week: string, eventId: string): Promise<DeliveryResult> {
    if (!this.deliveryAvailable) return emptyResult();
    const client = this.connection(), withdrawn = (await client.execute({ sql: 'SELECT g.name FROM schedule_weeks w JOIN groups g ON g.id=w.group_id WHERE w.group_id=? AND w.week_start=? AND w.published=0', args: [groupId, week] })).rows[0];
    if (!withdrawn) return emptyResult();
    const rows = (await client.execute({ sql: 'SELECT p.*,u.group_id AS notification_group_id,0 AS notification_changes,1 AS notification_cancellations FROM push_subscriptions p JOIN users u ON u.id=p.user_id JOIN notification_preferences n ON n.user_id=u.id WHERE u.group_id=? AND n.cancellations=1 AND (p.session_hash IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=p.user_id AND s.token_hash=p.session_hash AND s.expires_at>?))', args: [groupId, this.now()] })).rows;
    const eventKey = `withdrawal:${groupId}:${week}:${digest(eventId)}`;
    const result = await this.recipients(rows, eventKey, { title: 'Расписание снято с публикации', body: `${withdrawn.name} · неделя с ${formatDate(week)}. Администратор убрал эту версию расписания. Проверьте обновления в приложении.`, tag: `pary-${eventKey}`, kind: 'cancellations', url: scheduleLink({date:week,groupId}) }, 3600);
    if (result.failed) throw new ApiError('Push-служба временно недоступна.', 503, 'PUSH_RETRY');
    return result;
  }
  async deliver(notification: Notification): Promise<NotificationDelivery> {
    if (!this.deliveryAvailable) return { delivered: false, reason: 'disabled' };
    if (notification.kind !== 'beforeLesson' && notification.kind !== 'lessonStart') return { delivered: false, reason: 'not_subscribed' };
    const row = (await this.connection().execute({ sql: 'SELECT j.id FROM notification_jobs j JOIN lessons l ON l.id=j.lesson_id JOIN users u ON u.group_id=l.group_id WHERE j.lesson_id=? AND u.id=? AND j.starts_at=l.starts_at LIMIT 1', args: [notification.lessonId, notification.userId] })).rows[0];
    if (!row) return { delivered: false, reason: 'not_subscribed' };
    const result = await this.deliverReminder(String(row.id), notification.kind, notification.userId);
    return result.sent ? { delivered: true } : { delivered: false, reason: 'not_subscribed' };
  }
}

export const notificationService = new WebPushNotificationService();
export const notificationStatus = (userId: string) => notificationService.status(userId);
export const savePushSubscription = (userId: string, payload: unknown, token?: string) => notificationService.saveSubscription(userId, payload, token);
export const removePushSubscription = (userId: string, payload: unknown) => notificationService.removeSubscription(userId, payload);
export const testPushNotification = (userId: string, payload: unknown) => notificationService.test(userId, payload);
export const planReminderJobs = (groupId: string) => notificationService.plan(groupId);
export const revokeSessionSubscriptions = (userId: string, token: string | undefined) => notificationService.revokeSession(userId, token);
export const rotateSessionSubscriptions = (userId: string, oldToken: string | undefined, newToken: string) => notificationService.rotateSession(userId, oldToken, newToken);
export const revokeUserSubscriptions = (userId: string) => notificationService.revokeUser(userId);
export async function notifyGroupChanges(groupId: string, week: string, sinceMs: number): Promise<{ queued: boolean }> {
  if (!notificationService.deliveryAvailable) return { queued: false };
  const [{ start }, { groupChangesWorkflow }] = await Promise.all([import('workflow/api'), import('../../workflows/group-changes')]);
  await start(groupChangesWorkflow, [groupId, week, sinceMs]);
  return { queued: true };
}
export async function notifyScheduleWithdrawal(groupIds: string[], week: string, eventKey: string): Promise<{ queued: number }> {
  if (!notificationService.deliveryAvailable) return { queued: 0 };
  const [{ start }, { scheduleWithdrawalWorkflow }] = await Promise.all([import('workflow/api'), import('../../workflows/group-changes')]);
  let queued = 0;
  for (const groupId of [...new Set(groupIds)].slice(0, 100)) { await start(scheduleWithdrawalWorkflow, [groupId, week, eventKey]); queued++; }
  return { queued };
}
