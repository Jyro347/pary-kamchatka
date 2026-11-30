import directory from '../../public/teachers.json';

export type TeacherNameResolver = (value: string) => string;
export interface TeacherDirectoryEntry { id: string; fullName: string; aliases: string[]; revision: number }
export interface TeacherCatalog { teachers: TeacherDirectoryEntry[]; updatedAt: number }
export interface AdminTeacherCatalog extends TeacherCatalog { unresolved: string[] }
export const teacherKey = (value: string) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[\s.,]+/g, '');

// Only explicitly known spellings are expanded. A surname alone or different initials
// must never silently identify another person. Conflicting aliases remain unresolved.
export function createTeacherResolver(entries: readonly { fullName: string; aliases: readonly string[] }[]): TeacherNameResolver {
  const names = new Map<string, string | null>();
  for (const teacher of entries) {
    for (const alias of [teacher.fullName, ...teacher.aliases]) {
      const key = teacherKey(alias);
      names.set(key, names.has(key) && names.get(key) !== teacher.fullName ? null : teacher.fullName);
    }
  }
  return value => names.get(teacherKey(value)) ?? value;
}

export const TEACHER_NAMES: readonly string[] = directory.map(teacher => teacher.fullName).sort((a, b) => a.localeCompare(b, 'ru'));
export const teacherName: TeacherNameResolver = createTeacherResolver(directory);
export function teacherIdentity(value: string, resolve: TeacherNameResolver = teacherName): string { return teacherKey(resolve(value)); }

/** Copy public data without changing the raw snapshots used by import conflict checks. */
export function withTeacherName<T extends { teacher?: string }>(value: T, resolve: TeacherNameResolver = teacherName): T {
  return typeof value.teacher === 'string' ? { ...value, teacher: resolve(value.teacher) } : value;
}
