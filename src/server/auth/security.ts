import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { getClient } from '../db';
import { ApiError } from '../errors';

export function assertOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  const configured = process.env.APP_ORIGIN;
  const expected = configured ? new URL(configured).origin : new URL(request.url).origin;
  if (!origin || origin !== expected) throw new ApiError('Запрос отклонён: недопустимый источник.', 403, 'CSRF_ORIGIN');
}

export type RateLimitScope = 'register' | 'login' | 'recovery' | 'account';
const FIFTEEN_MINUTES = 15 * 60_000;
const DAY = 24 * 60 * 60_000;
const sourceLimits: Record<RateLimitScope, number> = { register: 8, login: 20, recovery: 8, account: 20 };
const accountLimits = { login: 10, recovery: 5, account: 8 } as const;
let cleanupCounter = 0;

function tooManyAttempts(): ApiError {
  return new ApiError('Слишком много попыток. Подождите немного и попробуйте снова.', 429, 'RATE_LIMITED');
}
function digest(value: string): string { return createHash('sha256').update(value).digest('hex'); }

/** Store the next permitted arrival time, never the raw address or login. */
async function tokenBucket(key: string, limit: number, windowMs: number, now: number): Promise<void> {
  const interval = Math.ceil(windowMs / limit);
  // GCRA: replenishment is continuous, so crossing a clock boundary cannot double the burst.
  // The WHERE clause both checks and consumes capacity atomically across server instances.
  const result = await getClient().execute({
    sql: `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
      ON CONFLICT(key) DO UPDATE SET
        window_start = MAX(rate_limits.window_start, ?) + ?,
        count = CASE WHEN rate_limits.window_start <= ? THEN 1 ELSE rate_limits.count + 1 END
      WHERE rate_limits.window_start <= ? RETURNING count`,
    args: [key, now + interval, now, interval, now, now + windowMs - interval],
  });
  if (!result.rows.length) throw tooManyAttempts();
}

function registrationDailyLimit(): number {
  const configured = Number(process.env.REGISTRATION_DAILY_LIMIT);
  return Number.isInteger(configured) && configured >= 8 && configured <= 1000 ? configured : 120;
}

async function dailyRegistrationLimit(identity: string, now: number): Promise<void> {
  const windowStart = Math.floor(now / DAY) * DAY;
  const result = await getClient().execute({
    sql: `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
      ON CONFLICT(key) DO UPDATE SET
        count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
        window_start = excluded.window_start
      WHERE rate_limits.window_start != excluded.window_start OR rate_limits.count < ? RETURNING count`,
    args: [`v2:register:day:${digest(identity)}`, windowStart, registrationDailyLimit()],
  });
  if (!result.rows.length) throw tooManyAttempts();
}

function canonicalAddress(value: string | null): string | null {
  if (!value || value.length > 64) return null;
  const address = value.trim();
  if (address.includes('%')) return null;
  const family = isIP(address);
  if (!family) return null;
  if (family === 4) return address;
  // WHATWG URL gives a canonical IPv6 spelling, including IPv4-mapped IPv6 addresses.
  return new URL(`http://[${address}]/`).hostname.slice(1, -1).toLowerCase();
}

function sourceIdentity(value: string): string {
  const canonical = canonicalAddress(value);
  if (!canonical || isIP(canonical) === 4) return canonical || value.trim().toLowerCase();
  const [left, right] = canonical.split('::');
  const first = left ? left.split(':') : [];
  const last = right ? right.split(':') : [];
  const groups = right !== undefined ? [...first, ...Array(8 - first.length - last.length).fill('0'), ...last] : first;
  const numbers = groups.map(group => Number.parseInt(group, 16));
  if (numbers.slice(0, 5).every(number => number === 0) && numbers[5] === 0xffff) {
    return [numbers[6] >> 8, numbers[6] & 255, numbers[7] >> 8, numbers[7] & 255].join('.');
  }
  // IPv6 clients can freely rotate the host portion of their address; share one /64 budget.
  return `ipv6:${numbers.slice(0, 4).map(number => number.toString(16)).join(':')}/64`;
}

/** Call before password hashing. These counters persist in the shared database. */
export async function enforceRateLimit(scope: RateLimitScope, ip: string, now = Date.now()): Promise<void> {
  if (++cleanupCounter % 100 === 0) {
    // Bound housekeeping work and discard only long-expired budgets; this cannot reset an active limit.
    await getClient().execute({
      sql: 'DELETE FROM rate_limits WHERE key IN (SELECT key FROM rate_limits WHERE window_start < ? LIMIT 500)',
      args: [now - 2 * DAY],
    });
  }
  const identity = sourceIdentity(ip);
  await tokenBucket(`v2:${scope}:source:${digest(identity)}`, sourceLimits[scope], FIFTEEN_MINUTES, now);
  if (scope === 'register') await dailyRegistrationLimit(identity, now);
}

/** An independent identity bucket also protects a targeted account when source IPs change. */
export async function enforceAccountRateLimit(scope: keyof typeof accountLimits, identity: string, now = Date.now()): Promise<void> {
  await tokenBucket(`v2:${scope}:identity:${digest(identity.trim().toUpperCase())}`, accountLimits[scope], FIFTEEN_MINUTES, now);
}

/** A low-friction trap for basic form-filling bots, alongside the server-side quotas. */
export function assertRegistrationHoneypot(payload: unknown): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const website = (payload as Record<string, unknown>).website;
  if (website !== undefined && website !== '') {
    throw new ApiError('Не удалось зарегистрироваться. Обновите страницу и попробуйте снова.', 400, 'REGISTRATION_REJECTED');
  }
}

export function requestIp(request: Request): string {
  // Vercel overwrites this header at its edge. Merely sending x-vercel-id is not proof of trust.
  if (process.env.VERCEL === '1') return canonicalAddress(request.headers.get('x-vercel-forwarded-for')) || 'local';
  // Enable only when the origin is inaccessible directly and the proxy overwrites x-real-ip.
  if (process.env.TRUST_PROXY === '1') return canonicalAddress(request.headers.get('x-real-ip')) || 'local';
  // Web Request has no socket address; a direct local server shares a conservative source bucket.
  return 'local';
}
