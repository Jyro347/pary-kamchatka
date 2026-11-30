import type {
  Bootstrap,
  Schedule,
  AttendanceMark,
  AttendanceReport,
  Change,
  Profile,
  Preferences,
  ImportDraft,
  ScheduleSource,
  AdminUser,
  AdminSchedule,
  AdminLessonInput,
  Group,
  Lesson,
  ScheduleOverview,
} from '@/domain/types';
import type { PdfImportOptions } from '@/domain/college-schedule';
import type { CatProgress } from '@/domain/cat-progress';

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
    public code?: string
  ) {
    super(message);
  }
}

export function getFastApiBaseUrl(): string | null {
  const configured =
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.VITE_API_URL ||
    '';
  if (configured) return configured.replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    const { protocol, hostname } = window.location;
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return `${protocol}//${hostname}:8000`;
    }
  }
  return null;
}

let cachedApiToken: { token: string; expiresAt: number } | null = null;
let inflightApiToken: Promise<string | null> | null = null;

export function clearRealtimeApiToken(): void {
  cachedApiToken = null;
  inflightApiToken = null;
}

async function getRealtimeApiToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if (cachedApiToken && cachedApiToken.expiresAt - Date.now() > 30_000) {
    return cachedApiToken.token;
  }
  if (!inflightApiToken) {
    inflightApiToken = fetch('/api/auth/realtime-token?purpose=api', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as { token?: string; expiresAt?: number };
        if (data.token && data.expiresAt) {
          cachedApiToken = { token: data.token, expiresAt: data.expiresAt };
          return data.token;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        inflightApiToken = null;
      });
  }
  return inflightApiToken;
}

async function request<T>(path: string, init?: RequestInit, useFastApi = false): Promise<T> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new ApiError('Нет подключения к интернету. Работает офлайн-режим.', 0, 'OFFLINE');
  }

  const backend = useFastApi ? getFastApiBaseUrl() : null;
  const url = backend ? `${backend}/api/v1${path}` : `/api${path}`;
  const credentials: RequestCredentials = backend ? 'include' : 'same-origin';
  const authHeaders: Record<string, string> = {};
  if (backend) {
    const bearer = await getRealtimeApiToken();
    if (bearer) {
      authHeaders['Authorization'] = `Bearer ${bearer}`;
    }
  }

  try {
    const response = await fetch(url, {
      ...init,
      credentials,
      cache: 'no-store',
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...authHeaders,
        ...init?.headers,
      },
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ApiError(
        response.status === 413
          ? 'PDF слишком большой. Максимальный размер — 4 МБ.'
          : 'Сервер вернул неполный ответ. Повторите запрос.',
        response.status
      );
    }
    if (!response.ok) {
      if (response.status === 401) clearRealtimeApiToken();
      const payload = body as { error?: string; detail?: { error?: string; code?: string }; code?: string };
      const message = payload.error || payload.detail?.error || 'Не удалось выполнить запрос';
      const code = payload.code || payload.detail?.code;
      throw new ApiError(message, response.status, code);
    }
    return body as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new ApiError('Нет связи с сервером. Проверьте подключение и попробуйте снова.');
  }
}

const write = <T>(path: string, body: unknown, method = 'POST', useFastApi = false) =>
  request<T>(path, { method, body: JSON.stringify(body) }, useFastApi);

export type NotificationStatus = {
  preferences: Preferences;
  unread: number;
  recentChanges: Change[];
};

export const api = {
  // Auth & Next.js session/PWA endpoints
  bootstrap: () => request<Bootstrap>('/bootstrap'),
  register: (body: { groupId: string; login: string; password: string; passwordConfirm: string; website?: string }) =>
    write<{ user: Profile; preferences: Preferences; recoveryCode: string }>('/auth/register', body),
  login: (login: string, password: string) =>
    write<{ user: Profile; preferences: Preferences }>('/auth/login', { login, password }),
  recoverPassword: (body: { login: string; recoveryCode: string; password: string; passwordConfirm: string }) =>
    write<{ recoveryCode: string }>('/auth/recover', body),
  changeCredentials: (body: { currentPassword: string; login?: string; password?: string; passwordConfirm?: string }) =>
    write<{ user: Profile; preferences: Preferences }>('/account/credentials', body, 'PATCH'),
  issueRecoveryCode: (body: { currentPassword: string }) =>
    write<{ recoveryCode: string }>('/account/recovery-code', body),
  logout: () => {
    clearRealtimeApiToken();
    return write<{ ok: boolean }>('/auth/logout', {});
  },

  // FastAPI-connected REST endpoints (/api/v1/*)
  groups: (signal?: AbortSignal) => request<Group[]>('/groups', { signal }, true),
  schedule: async (week: string, signal?: AbortSignal) => {
    const path = '/schedule?week=' + encodeURIComponent(week);
    const schedule = await request<Schedule>(path, { signal }, true);
    // Next.js materializes later weeks from the currently published PDF.
    return !schedule.published && getFastApiBaseUrl() ? request<Schedule>(path, { signal }) : schedule;
  },
  scheduleOverview: (signal?: AbortSignal) =>
    request<ScheduleOverview>('/schedule/overview', { signal }, true),
  lessonDetail: (id: string, signal?: AbortSignal) =>
    request<Lesson>(`/lessons/${encodeURIComponent(id)}`, { signal }, true),
  note: (id: string, text: string) =>
    write<{ ok: boolean; lessonId: string; text: string }>(`/lessons/${encodeURIComponent(id)}/note`, { text }, 'PATCH', true),
  attendance: (id: string, value: AttendanceMark | null) =>
    write<{ ok: boolean; lessonId: string; value: AttendanceMark | null }>(`/lessons/${encodeURIComponent(id)}/attendance`, { value }, 'PATCH', true),
  profile: (body: { groupId?: string; preferences?: Preferences }) =>
    write<{ user: Profile; preferences: Preferences }>('/profile', body, 'PATCH', true),
  changes: (signal?: AbortSignal) =>
    request<{ changes: Change[]; unread: number }>('/changes', { signal }, true),
  readChanges: (ids: string[]) =>
    write<{ marked: number; unread: number }>('/changes/read', { ids }, 'POST', true),
  notifications: (signal?: AbortSignal) =>
    request<NotificationStatus>('/notifications', { signal }, true),
  adminWeeks: (week: string) =>
    request<{ groups: { id: string; name: string; published: boolean; version: number; lessonCount: number; source?: ScheduleSource }[] }>(
      '/admin/weeks?week=' + encodeURIComponent(week),
      undefined,
      true
    ),
  adminSchedule: (groupId: string, week: string) =>
    request<AdminSchedule>(
      '/admin/schedule?' + new URLSearchParams({ groupId, weekStart: week }),
      undefined,
      true
    ),
  saveAdminSchedule: (groupId: string, week: string, body: { version: number; changes: AdminLessonInput[] }) =>
    write<AdminSchedule>('/admin/schedule', { groupId, weekStart: week, ...body }, 'PATCH'),

  // Remaining Next.js endpoints (attendance report, cat assistant, PDF import, week withdrawal)
  catProgress: (signal?: AbortSignal) => request<CatProgress>('/cat', { signal }),
  catMonth: (signal?: AbortSignal) => request<{ groupId: string; month: string; completed: number; present: number }>('/cat/month', { signal }),
  feedCat: (requestId: string) => write<CatProgress>('/cat/feed', { requestId }),
  report: (month: string) => request<AttendanceReport>('/attendance?month=' + month),
  adminUsers: () => request<{ users: AdminUser[] }>('/admin/users'),
  deleteWeek: (week: string, versions: Record<string, number>) =>
    write<{ ok: true; affectedWeeks: number; restored: boolean }>('/admin/weeks/' + encodeURIComponent(week), { versions }, 'DELETE'),
  createDraft: (weekStart: string, file: File, options: PdfImportOptions, signal?: AbortSignal) => {
    const form = new FormData();
    form.set('weekStart', weekStart);
    form.set('file', file.type ? file : new File([file], file.name, { type: 'application/pdf' }));
    form.set('options', JSON.stringify(options));
    return request<ImportDraft>('/admin/drafts', { method: 'POST', body: form, signal });
  },
  confirmDraft: (id: string, confirmedIds: string[]) =>
    write<ImportDraft>(`/admin/drafts/${id}`, { confirmedIds }, 'PATCH'),
  cancelDraft: (id: string) => request<unknown>(`/admin/drafts/${id}`, { method: 'DELETE' }),
  publishDraft: (id: string) => write<ImportDraft>(`/admin/drafts/${id}/publish`, {}),
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Произошла ошибка. Попробуйте снова.';
}
