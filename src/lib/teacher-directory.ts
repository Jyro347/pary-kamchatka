import { createTeacherResolver, teacherName, type TeacherCatalog } from '@/domain/teachers';

export const TEACHER_STORAGE_KEY = 'pary:teachers:v1';
const MAX_CATALOG_BYTES = 500_000;
let refresh: Promise<void> | null = null;
let lastRefresh = 0;
function catalog(value: unknown): TeacherCatalog | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as TeacherCatalog;
  if (!Number.isFinite(row.updatedAt) || !Array.isArray(row.teachers) || row.teachers.length > 1000) return null;
  if (row.teachers.some(entry => !entry || typeof entry.id !== 'string' || entry.id.length > 100 || typeof entry.fullName !== 'string' || entry.fullName.length > 160 || !Number.isInteger(entry.revision) || !Array.isArray(entry.aliases) || entry.aliases.length > 64 || entry.aliases.some(alias => typeof alias !== 'string' || alias.length > 160))) return null;
  return { updatedAt: row.updatedAt, teachers: row.teachers.map(entry => ({ id: entry.id, fullName: entry.fullName, aliases: [...entry.aliases], revision: entry.revision })) };
}
export function saveTeacherCatalog(value: unknown): void {
  const parsed = catalog(value);
  if (!parsed || typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(parsed);
    if (serialized.length <= MAX_CATALOG_BYTES) window.localStorage.setItem(TEACHER_STORAGE_KEY, serialized);
  } catch { /* Optional public cache. It never contains account or lesson data. */ }
}
export function cachedTeacherCatalog(): TeacherCatalog | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TEACHER_STORAGE_KEY);
    return raw && raw.length <= MAX_CATALOG_BYTES ? catalog(JSON.parse(raw)) : null;
  } catch { return null; }
}
export function cachedTeacherResolver() {
  const parsed = cachedTeacherCatalog();
  // A saved empty directory is authoritative; deleted aliases must not reappear from the seed.
  return parsed ? createTeacherResolver(parsed.teachers) : teacherName;
}
export function refreshTeacherDirectory(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (refresh) return refresh;
  if (Date.now() - lastRefresh < 60_000) return Promise.resolve();
  refresh = fetch('/api/teachers', { credentials: 'omit', cache: 'no-store' }).then(async response => {
    if (!response.ok) return;
    const parsed = catalog(await response.json());
    if (parsed) { saveTeacherCatalog(parsed); lastRefresh = Date.now(); }
  }).catch(() => undefined).finally(() => { refresh = null; });
  return refresh;
}
