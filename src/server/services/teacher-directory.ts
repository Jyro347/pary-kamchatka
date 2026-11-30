import { randomUUID } from 'node:crypto';
import type { Client, Transaction } from '@libsql/client';
import { z } from 'zod';
import { createTeacherResolver, teacherKey, type AdminTeacherCatalog, type TeacherCatalog, type TeacherDirectoryEntry } from '@/domain/teachers';
import { getClient } from '../db';
import { ApiError } from '../errors';

type Executor = Pick<Client, 'execute'> | Pick<Transaction, 'execute'>;
const clean = (value: string) => value.trim().replace(/\s+/g, ' ');
const allowedName = /^[\p{L}\s.'’\-]+$/u;
const name = z.string().min(5).max(160).transform(clean).refine(value => allowedName.test(value) && value.split(' ').length >= 3, 'Укажите фамилию, имя и отчество полностью.');
const alias = z.string().min(3).max(160).transform(clean).refine(value => allowedName.test(value) && value.split(/[\s.,]+/).filter(Boolean).length >= 2, 'Для сокращения нужны фамилия и инициалы. Одной фамилии недостаточно.');
const fields = { fullName: name, aliases: z.array(alias).max(30) };
const createSchema = z.object(fields).strict();
const updateSchema = z.object({ ...fields, id: z.string().min(1).max(100), revision: z.number().int().min(1) }).strict();
const removeSchema = z.object({ id: z.string().min(1).max(100), revision: z.number().int().min(1) }).strict();
function validated<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ApiError(parsed.error.issues[0]?.message || 'Проверьте имя и сокращения преподавателя.', 400, 'INVALID_TEACHER');
  return parsed.data;
}
async function assertAdministrator(executor: Executor, administratorId: string): Promise<void> {
  const actor = (await executor.execute({ sql: 'SELECT role FROM users WHERE id=?', args: [administratorId] })).rows[0];
  if (actor?.role !== 'admin') throw new ApiError('Справочник доступен только администратору.', 403, 'FORBIDDEN');
}

/** Read one complete directory per operation; never mutate lesson rows or historical snapshots. */
export async function readTeacherCatalog(executor: Executor = getClient()): Promise<TeacherCatalog> {
  const result = await executor.execute('SELECT t.id,t.full_name,t.revision,a.alias,s.updated_at FROM teacher_directory_state s LEFT JOIN teacher_directory t ON 1=1 LEFT JOIN teacher_aliases a ON a.teacher_id=t.id WHERE s.id=1 ORDER BY t.full_name,t.id,a.alias_key');
  const teachers = new Map<string, TeacherDirectoryEntry>();
  for (const row of result.rows) {
    if (row.id == null) continue;
    const id = String(row.id);
    if (!teachers.has(id)) teachers.set(id, { id, fullName: String(row.full_name), aliases: [], revision: Number(row.revision) });
    if (row.alias != null && teacherKey(String(row.alias)) !== teacherKey(String(row.full_name))) teachers.get(id)!.aliases.push(String(row.alias));
  }
  return { teachers: [...teachers.values()], updatedAt: Number(result.rows[0]?.updated_at ?? 0) };
}
export async function readTeacherResolver(executor: Executor = getClient()) { return createTeacherResolver((await readTeacherCatalog(executor)).teachers); }

async function adminCatalog(executor: Executor): Promise<AdminTeacherCatalog> {
  const catalog = await readTeacherCatalog(executor), resolve = createTeacherResolver(catalog.teachers);
  const known = new Set(catalog.teachers.flatMap(teacher => [teacher.fullName, ...teacher.aliases]).map(teacherKey));
  const raw = await executor.execute("SELECT DISTINCT teacher FROM lessons WHERE teacher<>'' ORDER BY teacher");
  const unresolved = raw.rows.map(row => String(row.teacher)).filter(value => !known.has(teacherKey(value)) && resolve(value) === value && /(?:^|\s)[\p{Lu}Ё]\./u.test(value));
  return { ...catalog, unresolved };
}
function conflict(): never { throw new ApiError('Справочник уже изменился. Обновите список и проверьте имя заново.', 409, 'TEACHER_CONFLICT'); }

export class TeacherDirectoryService {
  constructor(private readonly client?: Client) {}
  private connection() { return this.client ?? getClient(); }
  async catalog(): Promise<TeacherCatalog> { return readTeacherCatalog(this.connection()); }
  async list(administratorId: string): Promise<AdminTeacherCatalog> { await assertAdministrator(this.connection(), administratorId); return adminCatalog(this.connection()); }
  private async write(administratorId: string, work: (tx: Transaction) => Promise<void>): Promise<AdminTeacherCatalog> {
    const tx = await this.connection().transaction('write');
    try {
      await assertAdministrator(tx, administratorId);
      await work(tx);
      await tx.execute({ sql: 'UPDATE teacher_directory_state SET updated_at=MAX(updated_at+1,?) WHERE id=1', args: [Date.now()] });
      const result = await adminCatalog(tx);
      await tx.commit(); return result;
    } catch (error) { if (!tx.closed) await tx.rollback(); throw error; }
    finally { tx.close(); }
  }
  private async aliases(tx: Transaction, id: string, fullName: string, values: string[]): Promise<void> {
    const unique = new Map([fullName, ...values].map(value => [teacherKey(value), value]));
    for (const key of unique.keys()) {
      const current = (await tx.execute({ sql: 'SELECT teacher_id FROM teacher_aliases WHERE alias_key=?', args: [key] })).rows[0];
      if (current && current.teacher_id !== id) throw new ApiError('Такое имя или сокращение уже закреплено за другим преподавателем. Уточните инициалы.', 409, 'TEACHER_ALIAS_CONFLICT');
    }
    await tx.execute({ sql: 'DELETE FROM teacher_aliases WHERE teacher_id=?', args: [id] });
    for (const [key, value] of unique) await tx.execute({ sql: 'INSERT INTO teacher_aliases (alias_key,teacher_id,alias) VALUES (?,?,?)', args: [key, id, value] });
  }
  async create(administratorId: string, input: unknown): Promise<AdminTeacherCatalog> {
    const data = validated(createSchema, input);
    return this.write(administratorId, async tx => {
      const id = randomUUID();
      await tx.execute({ sql: 'INSERT INTO teacher_directory (id,full_name,revision) VALUES (?,?,1)', args: [id, data.fullName] });
      await this.aliases(tx, id, data.fullName, data.aliases);
    });
  }
  async update(administratorId: string, input: unknown): Promise<AdminTeacherCatalog> {
    const data = validated(updateSchema, input);
    return this.write(administratorId, async tx => {
      const existing = (await tx.execute({ sql: 'SELECT full_name,revision FROM teacher_directory WHERE id=?', args: [data.id] })).rows[0];
      if (!existing || Number(existing.revision) !== data.revision) conflict();
      // Existing schedules may already contain a full name. Keep it resolvable after a correction.
      await this.aliases(tx, data.id, data.fullName, [...data.aliases, String(existing.full_name)]);
      await tx.execute({ sql: 'UPDATE teacher_directory SET full_name=?,revision=revision+1 WHERE id=?', args: [data.fullName, data.id] });
    });
  }
  async remove(administratorId: string, input: unknown): Promise<AdminTeacherCatalog> {
    const data = validated(removeSchema, input);
    return this.write(administratorId, async tx => {
      const deleted = await tx.execute({ sql: 'DELETE FROM teacher_directory WHERE id=? AND revision=?', args: [data.id, data.revision] });
      if (deleted.rowsAffected !== 1) conflict();
    });
  }
}
export const teacherDirectoryService = new TeacherDirectoryService();
